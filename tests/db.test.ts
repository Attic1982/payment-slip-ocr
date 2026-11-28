import { beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../electron/db/connection';
import {
  addAlias,
  countActivePayments,
  getAliasesForSchool,
  getRoster,
  getSchoolProgress,
  getStudentSummary,
  insertPayment,
  updatePayment,
  upsertSchool,
  upsertStudent,
  type PaymentInput,
} from '../electron/db/repo';

const basePayment = (over: Partial<PaymentInput>): PaymentInput => ({
  fiscal_year: 2026,
  school_id: null,
  student_id: null,
  ocr_school_name: null,
  ocr_class_text: null,
  ocr_name: null,
  ocr_amount: null,
  ocr_billed_amount: null,
  ocr_payment_date: null,
  paid_amount: null,
  payment_date: null,
  pdf_path: null,
  pdf_page_no: null,
  crop_name_path: null,
  crop_amount_path: null,
  status: 'NEEDS_REVIEW',
  review_reason: null,
  memo: null,
  ...over,
});

describe('DB', () => {
  let db: DB;
  let schoolId: number;
  let s1: number;
  let s2: number;
  let s3: number;

  beforeEach(() => {
    db = openDatabase(':memory:');
    schoolId = upsertSchool(db, { school_code: 'S001', name: '立川第二中学校', short_names: '立二中', default_amount: 12000 });
    s1 = upsertStudent(db, { fiscal_year: 2026, school_id: schoolId, class_name: '1', class_order: 1, attendance_no: 1, name: '山田 太郎' }).id;
    s2 = upsertStudent(db, { fiscal_year: 2026, school_id: schoolId, class_name: '1', class_order: 1, attendance_no: 2, name: '髙橋 花子', expected_amount: 10000 }).id;
    s3 = upsertStudent(db, { fiscal_year: 2026, school_id: schoolId, class_name: 'ひまわり', class_order: 9, attendance_no: 1, name: '小林 翔' }).id;
  });

  it('外部キーが有効', () => {
    const fk = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    expect(fk.foreign_keys).toBe(1);
    expect(() => insertPayment(db, basePayment({ student_id: 9999 }))).toThrow();
  });

  it('学校の upsert は既存の略称・既定金額を維持', () => {
    const id = upsertSchool(db, { school_code: 'S001', name: '立川第二中学校', short_names: '', default_amount: null });
    expect(id).toBe(schoolId);
    const row = db.prepare('SELECT short_names, default_amount FROM schools WHERE id = ?').get(id) as Record<string, unknown>;
    expect(row).toEqual({ short_names: '立二中', default_amount: 12000 });
  });

  it('生徒の upsert（同一キーは更新）と norm_name 自動生成', () => {
    const r = upsertStudent(db, { fiscal_year: 2026, school_id: schoolId, class_name: '1', class_order: 1, attendance_no: 1, name: '山田 太朗' });
    expect(r).toEqual({ id: s1, inserted: false });
    const roster = getRoster(db, 2026, schoolId);
    expect(roster.find((x) => x.id === s1)?.norm_name).toBe('山田太朗');
    expect(roster.find((x) => x.id === s2)?.norm_name).toBe('高橋花子');
  });

  it('名簿の振込予定額は 生徒 → 学校既定 で解決', () => {
    const roster = getRoster(db, 2026, schoolId);
    expect(roster.find((x) => x.id === s1)?.expected_amount).toBe(12000);
    expect(roster.find((x) => x.id === s2)?.expected_amount).toBe(10000);
  });

  it('別名の登録（正式名と同じものは登録しない・重複無視）', () => {
    expect(addAlias(db, s1, '山田 一男様')).toBe(true);
    expect(addAlias(db, s1, '山田一男')).toBe(false);
    expect(addAlias(db, s1, '山田太郎')).toBe(false);
    expect(getAliasesForSchool(db, 2026, schoolId)).toEqual([{ student_id: s1, norm_alias: '山田一男' }]);
  });

  it('集計ビュー: APPROVED のみ合算し、未納/入金済/過不足ありを判定', () => {
    insertPayment(db, basePayment({ school_id: schoolId, student_id: s1, paid_amount: 12000, payment_date: '2026-11-01', status: 'APPROVED' }));
    insertPayment(db, basePayment({ school_id: schoolId, student_id: s2, paid_amount: 6000, payment_date: '2026-10-01', status: 'APPROVED' }));
    insertPayment(db, basePayment({ school_id: schoolId, student_id: s2, paid_amount: 3000, payment_date: '2026-11-15', status: 'APPROVED', memo: '追加' }));
    insertPayment(db, basePayment({ school_id: schoolId, student_id: s3, paid_amount: 12000, status: 'AUTO_MATCH' })); // 未承認

    const sum = getStudentSummary(db, 2026, schoolId);
    const byId = new Map(sum.map((r) => [r.student_id, r]));
    expect(byId.get(s1)).toMatchObject({ total_paid: 12000, diff_amount: 0, payment_status: '入金済', payment_count: 1 });
    expect(byId.get(s2)).toMatchObject({
      total_paid: 9000,
      diff_amount: -1000,
      payment_status: '過不足あり',
      payment_count: 2,
      latest_payment_date: '2026-11-15',
      payment_memos: '追加',
    });
    expect(byId.get(s3)).toMatchObject({ total_paid: 0, payment_status: '未納', payment_count: 0, diff_amount: -12000 });
    // class_order 順
    expect(sum.map((r) => r.student_id)).toEqual([s1, s2, s3]);
  });

  it('有効入金件数は IGNORED を除外', () => {
    const p1 = insertPayment(db, basePayment({ student_id: s1, status: 'AUTO_MATCH' }));
    insertPayment(db, basePayment({ student_id: s1, status: 'IGNORED' }));
    expect(countActivePayments(db, s1)).toBe(1);
    expect(countActivePayments(db, s1, p1)).toBe(0);
    updatePayment(db, p1, { status: 'IGNORED' });
    expect(countActivePayments(db, s1)).toBe(0);
  });

  it('学校別進捗', () => {
    insertPayment(db, basePayment({ school_id: schoolId, student_id: s1, paid_amount: 12000, status: 'APPROVED' }));
    insertPayment(db, basePayment({ school_id: schoolId, status: 'NEEDS_REVIEW' }));
    const [p] = getSchoolProgress(db, 2026);
    expect(p).toMatchObject({ student_count: 3, paid_count: 1, unpaid_count: 2, mismatch_count: 0, review_count: 1, pending_auto_count: 0 });
  });

  it('生徒削除時、入金の student_id は NULL になる', () => {
    const pid = insertPayment(db, basePayment({ student_id: s3, status: 'APPROVED' }));
    db.prepare('DELETE FROM students WHERE id = ?').run(s3);
    const row = db.prepare('SELECT student_id FROM payments WHERE id = ?').get(pid) as { student_id: number | null };
    expect(row.student_id).toBeNull();
  });
});
