/**
 * リポジトリ（DBアクセス関数群）
 */
import type { DB } from './connection';
import { nn } from './connection';
import {
  cleanSchoolName,
  formatStandardSchoolName,
  isValidAutoSchoolName,
  normalizeName,
} from '../../src/shared/normalize';
import { matchSchool, type AliasEntry, type RosterStudent, type SchoolEntry } from '../../src/shared/matching';
import type { Payment, PaymentStatus, School, Student, StudentPaymentSummary } from '../../src/shared/types';

type Row = Record<string, unknown>;

// ------------------------------------------------------------------
// schools
// ------------------------------------------------------------------

export interface SchoolInput {
  school_code: string;
  name: string;
  short_names?: string | null;
  default_amount?: number | null;
}

/** 学校を登録/更新して id を返す（空の略称・既定金額は既存値を維持） */
export function upsertSchool(db: DB, s: SchoolInput): number {
  const row = db
    .prepare(
      `INSERT INTO schools (school_code, name, short_names, default_amount)
       VALUES (:code, :name, :short, :amount)
       ON CONFLICT(school_code) DO UPDATE SET
         name = excluded.name,
         short_names = CASE WHEN excluded.short_names = '' THEN schools.short_names ELSE excluded.short_names END,
         default_amount = COALESCE(excluded.default_amount, schools.default_amount)
       RETURNING id`,
    )
    .get({
      code: s.school_code.trim(),
      name: s.name.trim(),
      short: (s.short_names ?? '').trim(),
      amount: nn(s.default_amount),
    }) as { id: number };
  return Number(row.id);
}

export function listSchools(db: DB): School[] {
  return db.prepare('SELECT * FROM schools ORDER BY school_code').all() as unknown as School[];
}

export function getSchool(db: DB, id: number): School | undefined {
  return db.prepare('SELECT * FROM schools WHERE id = ?').get(id) as unknown as School | undefined;
}

export function updateSchool(db: DB, id: number, patch: Partial<Omit<School, 'id' | 'created_at'>>): void {
  const keys = Object.keys(patch).filter((k) => ['school_code', 'name', 'short_names', 'default_amount'].includes(k));
  if (keys.length === 0) return;
  const sets = keys.map((k) => `${k} = :${k}`).join(', ');
  const params: Record<string, string | number | null> = { id };
  for (const k of keys) params[k] = nn((patch as Row)[k] as string | number | null);
  db.prepare(`UPDATE schools SET ${sets} WHERE id = :id`).run(params);
}

export function schoolEntries(db: DB): SchoolEntry[] {
  return db.prepare('SELECT id, name, short_names FROM schools').all() as unknown as SchoolEntry[];
}

/** 次の自動採番学校コード（S001, S002, ...） */
export function nextSchoolCode(db: DB): string {
  const codes = listSchools(db)
    .map((s) => /^S(\d+)$/u.exec(s.school_code)?.[1])
    .filter((x): x is string => !!x)
    .map(Number);
  const n = (codes.length ? Math.max(...codes) : 0) + 1;
  return `S${String(n).padStart(3, '0')}`;
}

/**
 * OCR等で得た学校名から既存学校を検索し、見つからなければ妥当な学校名に限り自動登録する。
 */
export function findOrCreateSchoolByName(
  db: DB,
  rawSchoolName: string | null | undefined,
  defaultAmount: number | null = null,
): { schoolId: number; created: boolean } | null {
  const cleaned = cleanSchoolName(rawSchoolName);
  if (!cleaned) return null;
  const matchedId = matchSchool(cleaned, schoolEntries(db));
  if (matchedId !== null) {
    return { schoolId: matchedId, created: false };
  }
  if (!isValidAutoSchoolName(cleaned)) {
    return null;
  }
  const standardName = formatStandardSchoolName(cleaned) || cleaned;
  const schoolId = upsertSchool(db, {
    school_code: nextSchoolCode(db),
    name: standardName,
    short_names: '',
    default_amount: defaultAmount,
  });
  return { schoolId, created: true };
}

// ------------------------------------------------------------------
// students
// ------------------------------------------------------------------

export interface StudentInput {
  fiscal_year: number;
  school_id: number;
  class_name: string;
  class_order: number;
  attendance_no: number;
  name: string;
  kana?: string | null;
  expected_amount?: number | null;
  memo?: string | null;
}

/** 生徒を登録/更新（キー: 年度・学校・クラス・出席番号）。norm_name は自動生成 */
export function upsertStudent(db: DB, s: StudentInput): { id: number; inserted: boolean } {
  const existing = db
    .prepare(
      'SELECT id FROM students WHERE fiscal_year = ? AND school_id = ? AND class_name = ? AND attendance_no = ?',
    )
    .get(s.fiscal_year, s.school_id, s.class_name, s.attendance_no) as { id: number } | undefined;
  const params = {
    fy: s.fiscal_year,
    school: s.school_id,
    cls: s.class_name,
    ord: s.class_order,
    no: s.attendance_no,
    name: s.name.trim(),
    norm: normalizeName(s.name),
    kana: nn(s.kana),
    amount: nn(s.expected_amount),
    memo: nn(s.memo),
  };
  if (existing) {
    db.prepare(
      `UPDATE students SET class_order = :ord, name = :name, norm_name = :norm, kana = :kana,
         expected_amount = :amount, memo = :memo
       WHERE fiscal_year = :fy AND school_id = :school AND class_name = :cls AND attendance_no = :no`,
    ).run(params);
    return { id: Number(existing.id), inserted: false };
  }
  const r = db
    .prepare(
      `INSERT INTO students (fiscal_year, school_id, class_name, class_order, attendance_no, name, norm_name, kana, expected_amount, memo)
       VALUES (:fy, :school, :cls, :ord, :no, :name, :norm, :kana, :amount, :memo)`,
    )
    .run(params);
  return { id: Number(r.lastInsertRowid), inserted: true };
}

export function getStudent(db: DB, id: number): Student | undefined {
  return db.prepare('SELECT * FROM students WHERE id = ?').get(id) as unknown as Student | undefined;
}

export function listStudents(db: DB, fiscalYear: number, schoolId: number): Student[] {
  return db
    .prepare(
      'SELECT * FROM students WHERE fiscal_year = ? AND school_id = ? ORDER BY class_order, class_name, attendance_no',
    )
    .all(fiscalYear, schoolId) as unknown as Student[];
}

/** 氏名照合用の名簿（振込予定額は 生徒 → 学校既定 の順で解決） */
export function getRoster(db: DB, fiscalYear: number, schoolId: number): RosterStudent[] {
  return db
    .prepare(
      `SELECT s.id, s.class_name, s.name, s.norm_name,
              COALESCE(s.expected_amount, sc.default_amount) AS expected_amount
       FROM students s JOIN schools sc ON sc.id = s.school_id
       WHERE s.fiscal_year = ? AND s.school_id = ?
       ORDER BY s.class_order, s.attendance_no`,
    )
    .all(fiscalYear, schoolId) as unknown as RosterStudent[];
}

export function resolveExpectedAmount(db: DB, studentId: number): number | null {
  const r = db
    .prepare(
      `SELECT COALESCE(s.expected_amount, sc.default_amount) AS amt
       FROM students s JOIN schools sc ON sc.id = s.school_id WHERE s.id = ?`,
    )
    .get(studentId) as { amt: number | null } | undefined;
  return r?.amt ?? null;
}

// ------------------------------------------------------------------
// student_aliases
// ------------------------------------------------------------------

export function getAliasesForSchool(db: DB, fiscalYear: number, schoolId: number): AliasEntry[] {
  return db
    .prepare(
      `SELECT a.student_id, a.norm_alias FROM student_aliases a
       JOIN students s ON s.id = a.student_id
       WHERE s.fiscal_year = ? AND s.school_id = ?`,
    )
    .all(fiscalYear, schoolId) as unknown as AliasEntry[];
}

/**
 * 別名を登録する。正規化後に空、または生徒の正式名と同じ場合は登録しない。
 * @returns 新規登録したら true
 */
export function addAlias(db: DB, studentId: number, rawAlias: string): boolean {
  const norm = normalizeName(rawAlias);
  if (!norm) return false;
  const st = getStudent(db, studentId);
  if (!st || st.norm_name === norm) return false;
  const r = db
    .prepare('INSERT OR IGNORE INTO student_aliases (student_id, norm_alias) VALUES (?, ?)')
    .run(studentId, norm);
  return Number(r.changes) > 0;
}

export function listAliases(db: DB, studentId: number): { id: number; norm_alias: string; created_at: string }[] {
  return db
    .prepare('SELECT id, norm_alias, created_at FROM student_aliases WHERE student_id = ? ORDER BY id')
    .all(studentId) as unknown as { id: number; norm_alias: string; created_at: string }[];
}

export function deleteAlias(db: DB, aliasId: number): void {
  db.prepare('DELETE FROM student_aliases WHERE id = ?').run(aliasId);
}

// ------------------------------------------------------------------
// payments
// ------------------------------------------------------------------

export type PaymentInput = Omit<Payment, 'id' | 'created_at' | 'approved_at'> & { approved_at?: string | null };

const PAYMENT_COLUMNS = [
  'fiscal_year', 'school_id', 'student_id',
  'ocr_school_name', 'ocr_class_text', 'ocr_name', 'ocr_amount', 'ocr_billed_amount', 'ocr_payment_date',
  'paid_amount', 'payment_date',
  'pdf_path', 'pdf_page_no', 'crop_name_path', 'crop_amount_path',
  'status', 'review_reason', 'memo', 'approved_at',
] as const;

export function insertPayment(db: DB, p: PaymentInput): number {
  const cols = PAYMENT_COLUMNS.join(', ');
  const vals = PAYMENT_COLUMNS.map((c) => `:${c}`).join(', ');
  const params: Record<string, string | number | null> = {};
  for (const c of PAYMENT_COLUMNS) params[c] = nn((p as unknown as Row)[c] as string | number | null);
  const r = db.prepare(`INSERT INTO payments (${cols}) VALUES (${vals})`).run(params);
  return Number(r.lastInsertRowid);
}

export function updatePayment(db: DB, id: number, patch: Partial<PaymentInput>): void {
  const keys = Object.keys(patch).filter((k) => (PAYMENT_COLUMNS as readonly string[]).includes(k));
  if (keys.length === 0) return;
  const sets = keys.map((k) => `${k} = :${k}`).join(', ');
  const params: Record<string, string | number | null> = { id };
  for (const k of keys) params[k] = nn((patch as Row)[k] as string | number | null);
  db.prepare(`UPDATE payments SET ${sets} WHERE id = :id`).run(params);
}

export function getPayment(db: DB, id: number): Payment | undefined {
  return db.prepare('SELECT * FROM payments WHERE id = ?').get(id) as unknown as Payment | undefined;
}

export function deletePayment(db: DB, id: number): number {
  const r = db.prepare('DELETE FROM payments WHERE id = ?').run(id);
  return Number(r.changes);
}

export function countPaymentsByPdfPath(db: DB, pdfPath: string): number {
  const r = db.prepare('SELECT COUNT(*) AS n FROM payments WHERE pdf_path = ?').get(pdfPath) as {
    n: number;
  };
  return Number(r.n);
}

/** 生徒の有効な入金件数（IGNORED 以外）。excludeId は判定対象の伝票自身 */
export function countActivePayments(db: DB, studentId: number, excludeId?: number): number {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS n FROM payments WHERE student_id = ? AND status <> 'IGNORED' AND id <> ?`,
    )
    .get(studentId, excludeId ?? -1) as { n: number };
  return Number(r.n);
}

export interface PaymentFilter {
  fiscal_year: number;
  statuses?: PaymentStatus[];
  school_id?: number | null;
  student_id?: number;
  created_date?: string; // 'YYYY-MM-DD'
}

export function listPayments(db: DB, f: PaymentFilter): Payment[] {
  const where: string[] = ['fiscal_year = :fy'];
  const params: Record<string, string | number | null> = { fy: f.fiscal_year };
  if (f.statuses && f.statuses.length > 0) {
    where.push(`status IN (${f.statuses.map((_, i) => `:st${i}`).join(', ')})`);
    f.statuses.forEach((s, i) => (params[`st${i}`] = s));
  }
  if (f.school_id !== undefined) {
    if (f.school_id === null) where.push('school_id IS NULL');
    else {
      where.push('school_id = :school');
      params.school = f.school_id;
    }
  }
  if (f.student_id !== undefined) {
    where.push('student_id = :student');
    params.student = f.student_id;
  }
  if (f.created_date) {
    where.push('substr(created_at, 1, 10) = :cdate');
    params.cdate = f.created_date;
  }
  return db
    .prepare(`SELECT * FROM payments WHERE ${where.join(' AND ')} ORDER BY id`)
    .all(params) as unknown as Payment[];
}

// ------------------------------------------------------------------
// 集計
// ------------------------------------------------------------------

export function getStudentSummary(db: DB, fiscalYear: number, schoolId: number): StudentPaymentSummary[] {
  return db
    .prepare(
      `SELECT * FROM v_student_payment_summary
       WHERE fiscal_year = ? AND school_id = ?
       ORDER BY class_order, class_name, attendance_no`,
    )
    .all(fiscalYear, schoolId) as unknown as StudentPaymentSummary[];
}

export interface SchoolProgress {
  school_id: number;
  school_code: string;
  school_name: string;
  student_count: number;
  paid_count: number;
  unpaid_count: number;
  mismatch_count: number;
  review_count: number;
  pending_auto_count: number;
}

/** 学校ごとの進捗（台帳一覧用） */
export function getSchoolProgress(db: DB, fiscalYear: number): SchoolProgress[] {
  return db
    .prepare(
      `SELECT sc.id AS school_id, sc.school_code, sc.name AS school_name,
              COALESCE(v.student_count, 0)  AS student_count,
              COALESCE(v.paid_count, 0)     AS paid_count,
              COALESCE(v.unpaid_count, 0)   AS unpaid_count,
              COALESCE(v.mismatch_count, 0) AS mismatch_count,
              COALESCE(p.review_count, 0)   AS review_count,
              COALESCE(p.auto_count, 0)     AS pending_auto_count
       FROM schools sc
       LEFT JOIN (
         SELECT school_id, COUNT(*) AS student_count,
                SUM(payment_status = '入金済')     AS paid_count,
                SUM(payment_status = '未納')       AS unpaid_count,
                SUM(payment_status = '過不足あり') AS mismatch_count
         FROM v_student_payment_summary WHERE fiscal_year = :fy GROUP BY school_id
       ) v ON v.school_id = sc.id
       LEFT JOIN (
         SELECT school_id,
                SUM(status = 'NEEDS_REVIEW') AS review_count,
                SUM(status = 'AUTO_MATCH')   AS auto_count
         FROM payments WHERE fiscal_year = :fy GROUP BY school_id
       ) p ON p.school_id = sc.id
       WHERE v.student_count IS NOT NULL OR p.school_id IS NOT NULL
       ORDER BY sc.school_code`,
    )
    .all({ fy: fiscalYear }) as unknown as SchoolProgress[];
}
