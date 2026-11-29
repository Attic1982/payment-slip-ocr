/**
 * 検品サービス（承認・一括承認・保留・無視・削除・別名自動学習・生徒あいまい検索）
 */
import fs from 'fs';
import type { DB } from '../db/connection';
import { transaction } from '../db/connection';
import { resolveSafeDataPath } from '../config';
import {
  addAlias,
  countPaymentsByPdfPath,
  deletePayment,
  getPayment,
  listStudents,
  updatePayment,
} from '../db/repo';
import { movePaymentImagesToSchool } from './ingest';
import { todayYmd } from '../../src/shared/dateParse';
import { levenshtein, normalizeName } from '../../src/shared/normalize';
import type {
  ApprovePaymentInput,
  Payment,
  PaymentReviewItem,
  PaymentStatus,
  ReviewSummary,
  Student,
} from '../../src/shared/types';

function nowLocalDateTime(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

export interface ReviewListFilter {
  fiscal_year: number;
  statuses?: PaymentStatus[];
  school_id?: number | null;
}

/** 検品画面用のJOIN済み伝票一覧を取得する */
export function listReviewItems(db: DB, f: ReviewListFilter): PaymentReviewItem[] {
  const where: string[] = ['p.fiscal_year = :fy'];
  const params: Record<string, string | number | null> = { fy: f.fiscal_year };

  if (f.statuses && f.statuses.length > 0) {
    where.push(`p.status IN (${f.statuses.map((_, i) => `:st${i}`).join(', ')})`);
    f.statuses.forEach((s, i) => (params[`st${i}`] = s));
  }
  if (f.school_id !== undefined) {
    if (f.school_id === null) where.push('p.school_id IS NULL');
    else {
      where.push('p.school_id = :school');
      params.school = f.school_id;
    }
  }

  return db
    .prepare(
      `SELECT p.*,
              sc.school_code                                  AS school_code,
              sc.name                                         AS school_name,
              st.name                                         AS student_name,
              st.class_name                                   AS student_class_name,
              st.attendance_no                                AS student_attendance_no,
              COALESCE(st.expected_amount, sc.default_amount) AS expected_amount
       FROM payments p
       LEFT JOIN schools sc  ON sc.id = p.school_id
       LEFT JOIN students st ON st.id = p.student_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.id DESC`,
    )
    .all(params) as unknown as PaymentReviewItem[];
}

/** 本日および年度全体のステータス別件数サマリー */
export function getReviewSummary(
  db: DB,
  fiscalYear: number,
  today: string = todayYmd(),
): ReviewSummary {
  const row = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) = :today AND status = 'AUTO_MATCH' THEN 1 ELSE 0 END), 0)   AS todayAutoCount,
         COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) = :today AND status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END), 0) AS todayReviewCount,
         COALESCE(SUM(CASE WHEN substr(created_at, 1, 10) = :today AND status = 'APPROVED' THEN 1 ELSE 0 END), 0)     AS todayApprovedCount,
         COALESCE(SUM(CASE WHEN status = 'AUTO_MATCH' THEN 1 ELSE 0 END), 0)                                          AS totalAutoCount,
         COALESCE(SUM(CASE WHEN status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END), 0)                                        AS totalReviewCount,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END), 0)                                            AS totalApprovedCount
       FROM payments
       WHERE fiscal_year = :fy`,
    )
    .get({ fy: fiscalYear, today }) as unknown as ReviewSummary;

  return {
    todayAutoCount: Number(row.todayAutoCount),
    todayReviewCount: Number(row.todayReviewCount),
    todayApprovedCount: Number(row.todayApprovedCount),
    totalAutoCount: Number(row.totalAutoCount),
    totalReviewCount: Number(row.totalReviewCount),
    totalApprovedCount: Number(row.totalApprovedCount),
  };
}

/**
 * 伝票を承認する。
 * - 学校が変更された場合はクロップ画像を新学校フォルダへ移動
 * - OCR読取氏名が生徒の正式名と異なる場合、student_aliases に自動学習する
 */
export function approvePayment(
  db: DB,
  dataDir: string,
  input: ApprovePaymentInput,
): { payment: PaymentReviewItem; aliasLearned: boolean } {
  const existing = getPayment(db, input.paymentId);
  if (!existing) throw new Error(`伝票 ID=${input.paymentId} が見つかりません`);
  if (input.schoolId === null || input.studentId === null) {
    throw new Error('承認するには学校と生徒を指定してください');
  }
  if (input.paidAmount === null || !Number.isFinite(input.paidAmount)) {
    throw new Error('承認するには確定金額を入力してください');
  }

  let aliasLearned = false;
  transaction(db, () => {
    updatePayment(db, input.paymentId, {
      school_id: input.schoolId,
      student_id: input.studentId,
      paid_amount: Math.round(input.paidAmount!),
      payment_date: input.paymentDate || null,
      memo: input.memo ?? null,
      status: 'APPROVED',
      review_reason: null,
      approved_at: nowLocalDateTime(),
    });

    if (existing.ocr_name) {
      aliasLearned = addAlias(db, input.studentId!, existing.ocr_name);
    }
  });

  if (existing.school_id !== input.schoolId) {
    movePaymentImagesToSchool(db, dataDir, input.paymentId, input.schoolId);
  }

  const updated = listReviewItems(db, { fiscal_year: existing.fiscal_year }).find(
    (p) => p.id === input.paymentId,
  )!;
  return { payment: updated, aliasLearned };
}

/** 自動一致（AUTO_MATCH）を一括承認する */
export function bulkApproveAutoMatches(
  db: DB,
  fiscalYear: number,
  paymentIds?: number[],
): { approvedCount: number } {
  const now = nowLocalDateTime();
  return transaction(db, () => {
    if (paymentIds && paymentIds.length > 0) {
      const placeholders = paymentIds.map((_, i) => `:id${i}`).join(', ');
      const params: Record<string, string | number> = { fy: fiscalYear, now };
      paymentIds.forEach((id, i) => (params[`id${i}`] = id));
      const r = db
        .prepare(
          `UPDATE payments
           SET status = 'APPROVED', review_reason = NULL, approved_at = :now
           WHERE fiscal_year = :fy AND status = 'AUTO_MATCH' AND id IN (${placeholders})`,
        )
        .run(params);
      return { approvedCount: Number(r.changes) };
    }
    const r = db
      .prepare(
        `UPDATE payments
         SET status = 'APPROVED', review_reason = NULL, approved_at = :now
         WHERE fiscal_year = :fy AND status = 'AUTO_MATCH'`,
      )
      .run({ fy: fiscalYear, now });
    return { approvedCount: Number(r.changes) };
  });
}

/** 伝票を保留（NEEDS_REVIEW）として内容を保存する */
export function holdPayment(
  db: DB,
  dataDir: string,
  input: ApprovePaymentInput & { reviewReason?: string | null },
): PaymentReviewItem {
  const existing = getPayment(db, input.paymentId);
  if (!existing) throw new Error(`伝票 ID=${input.paymentId} が見つかりません`);

  updatePayment(db, input.paymentId, {
    school_id: input.schoolId,
    student_id: input.studentId,
    paid_amount: input.paidAmount !== null ? Math.round(input.paidAmount) : null,
    payment_date: input.paymentDate || null,
    memo: input.memo ?? null,
    status: 'NEEDS_REVIEW',
    review_reason: input.reviewReason ?? existing.review_reason ?? '保留',
    approved_at: null,
  });

  if (existing.school_id !== input.schoolId) {
    movePaymentImagesToSchool(db, dataDir, input.paymentId, input.schoolId);
  }

  return listReviewItems(db, { fiscal_year: existing.fiscal_year }).find(
    (p) => p.id === input.paymentId,
  )!;
}

/** 伝票を無視（IGNORED）にする */
export function ignorePayment(db: DB, paymentId: number, memo?: string | null): void {
  const existing = getPayment(db, paymentId);
  if (!existing) throw new Error(`伝票 ID=${paymentId} が見つかりません`);
  updatePayment(db, paymentId, {
    status: 'IGNORED',
    memo: memo !== undefined ? memo : existing.memo,
    approved_at: null,
  });
}

function safeUnlink(dataDir: string, relPath: string | null | undefined): void {
  if (!relPath) return;
  try {
    const full = resolveSafeDataPath(dataDir, relPath);
    if (full && fs.existsSync(full)) {
      fs.unlinkSync(full);
    }
  } catch {
    // ファイル削除失敗でDB削除を妨げない
  }
}

function cleanupPaymentFiles(
  db: DB,
  dataDir: string,
  targets: Pick<Payment, 'crop_name_path' | 'crop_amount_path' | 'pdf_path'>[],
): void {
  const pdfPaths = new Set<string>();
  for (const t of targets) {
    safeUnlink(dataDir, t.crop_name_path);
    safeUnlink(dataDir, t.crop_amount_path);
    if (t.pdf_path) pdfPaths.add(t.pdf_path);
  }
  for (const pdfPath of pdfPaths) {
    if (countPaymentsByPdfPath(db, pdfPath) === 0) {
      safeUnlink(dataDir, pdfPath);
    }
  }
}

/** 承認前（APPROVED 以外）の伝票と関連クロップ画像（他ページ未使用時はPDFも）を削除する */
export function deletePendingPayment(
  db: DB,
  dataDir: string,
  paymentId: number,
): { deleted: boolean } {
  const existing = getPayment(db, paymentId);
  if (!existing) throw new Error(`伝票 ID=${paymentId} が見つかりません`);
  if (existing.status === 'APPROVED') {
    throw new Error('承認済みの伝票は削除できません');
  }
  const changes = deletePayment(db, paymentId);
  cleanupPaymentFiles(db, dataDir, [existing]);
  return { deleted: changes > 0 };
}

/** 指定した ID 群のうち承認前（APPROVED 以外）の伝票を一括削除する */
export function deletePendingPayments(
  db: DB,
  dataDir: string,
  paymentIds: number[],
): { deletedCount: number } {
  const uniqueIds = Array.from(
    new Set(paymentIds.filter((id) => Number.isInteger(id) && id > 0)),
  );
  if (uniqueIds.length === 0) return { deletedCount: 0 };

  let targets: Pick<Payment, 'crop_name_path' | 'crop_amount_path' | 'pdf_path'>[] = [];
  let deletedCount = 0;

  transaction(db, () => {
    const placeholders = uniqueIds.map((_, i) => `:id${i}`).join(', ');
    const params: Record<string, number> = {};
    uniqueIds.forEach((id, i) => {
      params[`id${i}`] = id;
    });

    targets = db
      .prepare(
        `SELECT crop_name_path, crop_amount_path, pdf_path
         FROM payments
         WHERE status <> 'APPROVED' AND id IN (${placeholders})`,
      )
      .all(params) as unknown as Pick<Payment, 'crop_name_path' | 'crop_amount_path' | 'pdf_path'>[];

    if (targets.length === 0) return;

    const r = db
      .prepare(
        `DELETE FROM payments
         WHERE status <> 'APPROVED' AND id IN (${placeholders})`,
      )
      .run(params);
    deletedCount = Number(r.changes);
  });

  if (targets.length > 0) {
    cleanupPaymentFiles(db, dataDir, targets);
  }
  return { deletedCount };
}

/** 生徒のあいまい検索（氏名・正規化氏名・ふりがな・クラス・出席番号） */
export function searchStudents(
  db: DB,
  fiscalYear: number,
  schoolId: number,
  query: string,
  limit: number = 30,
): Student[] {
  const all = listStudents(db, fiscalYear, schoolId);
  const qRaw = query.trim().normalize('NFKC');
  if (!qRaw) return all.slice(0, limit);
  const qNorm = normalizeName(qRaw);
  const qLower = qRaw.toLowerCase();

  const scored: { st: Student; score: number }[] = [];
  for (const st of all) {
    let score = 0;
    if (qNorm && st.norm_name === qNorm) score = 100;
    else if (qNorm && st.norm_name.startsWith(qNorm)) score = 85;
    else if (qNorm && st.norm_name.includes(qNorm)) score = 70;
    else if (st.name.includes(qRaw) || (st.kana && st.kana.normalize('NFKC').includes(qRaw))) score = 65;
    else if (`${st.class_name}-${st.attendance_no}` === qRaw || `${st.class_name}組${st.attendance_no}` === qRaw) {
      score = 60;
    } else if (st.class_name.toLowerCase() === qLower) {
      score = 40;
    } else if (qNorm.length >= 2) {
      const dist = levenshtein(st.norm_name, qNorm);
      if (dist <= 2) score = 50 - dist * 10;
    }

    if (score > 0) scored.push({ st, score });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.st.class_order - b.st.class_order ||
      a.st.attendance_no - b.st.attendance_no,
  );
  return scored.slice(0, limit).map((x) => x.st);
}
