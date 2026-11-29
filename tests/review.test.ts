import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../electron/db/connection';
import {
  getPayment,
  getStudentSummary,
  listAliases,
  upsertSchool,
  upsertStudent,
} from '../electron/db/repo';
import { ingestPaymentPage } from '../electron/services/ingest';
import {
  approvePayment,
  bulkApproveAutoMatches,
  deletePendingPayment,
  deletePendingPayments,
  getReviewSummary,
  holdPayment,
  ignorePayment,
  listReviewItems,
  searchStudents,
} from '../electron/services/review';

const DUMMY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-review-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('review service', () => {
  let db: DB;
  let dataDir: string;
  let schoolId: number;
  let s1: number;
  let s2: number;

  beforeEach(() => {
    db = openDatabase(':memory:');
    dataDir = makeTmpDir();
    schoolId = upsertSchool(db, {
      school_code: 'S001',
      name: '草花小学校',
      short_names: '草花小',
      default_amount: 10000,
    });
    s1 = upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '1',
      class_order: 1,
      attendance_no: 1,
      name: '山田 太郎',
      kana: 'やまだ たろう',
    }).id;
    s2 = upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '2',
      class_order: 2,
      attendance_no: 5,
      name: '髙橋 花子',
      kana: 'たかはし はなこ',
    }).id;
  });

  it('保護者名義を手動紐づけして承認すると student_aliases に自動学習され、画像も移動する', () => {
    const ingested = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: 'pdfs/2026/20261128/test.pdf',
        pdfPageNo: 1,
        cropNameDataUrl: DUMMY_JPEG,
        cropAmountDataUrl: DUMMY_JPEG,
        ocr: {
          schoolName: '不明学校',
          className: '1組',
          name: '山田 一男', // 保護者名義
          transferAmount: 10000,
          actualPaidAmount: 10000,
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    );
    expect(ingested.payment.status).toBe('NEEDS_REVIEW');
    expect(ingested.payment.crop_name_path).toContain('_unassigned');

    const res = approvePayment(db, dataDir, {
      paymentId: ingested.payment.id,
      schoolId,
      studentId: s1,
      paidAmount: 10000,
      paymentDate: '2026-11-28',
      memo: '保護者名義で確認',
    });

    expect(res.aliasLearned).toBe(true);
    expect(res.payment.status).toBe('APPROVED');
    expect(res.payment.crop_name_path).toBe(`images/2026/S001/${ingested.payment.id}_name.jpg`);
    expect(listAliases(db, s1).map((a) => a.norm_alias)).toEqual(['山田一男']);

    // ビューに反映されていること
    const summary = getStudentSummary(db, 2026, schoolId);
    const st1 = summary.find((x) => x.student_id === s1)!;
    expect(st1.payment_status).toBe('入金済');
    expect(st1.total_paid).toBe(10000);
  });

  it('一括承認で AUTO_MATCH のみ APPROVED に変わり、NEEDS_REVIEW は残る', () => {
    const p1 = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: null,
        pdfPageNo: 1,
        ocr: {
          schoolName: '草花小',
          className: '1組',
          name: '山田太郎',
          transferAmount: 10000,
          actualPaidAmount: 10000,
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    ).payment;

    const p2 = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: null,
        pdfPageNo: 2,
        ocr: {
          schoolName: '草花小',
          className: '2組',
          name: '高橋花子',
          transferAmount: 10000,
          actualPaidAmount: 9000, // 差額あり
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    ).payment;

    expect(p1.status).toBe('AUTO_MATCH');
    expect(p2.status).toBe('NEEDS_REVIEW');

    const { approvedCount } = bulkApproveAutoMatches(db, 2026);
    expect(approvedCount).toBe(1);

    const summary = getReviewSummary(db, 2026);
    expect(summary.totalApprovedCount).toBe(1);
    expect(summary.totalReviewCount).toBe(1);
    expect(summary.totalAutoCount).toBe(0);
  });

  it('保留と無視が正しくステータス更新される', () => {
    const p = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: null,
        pdfPageNo: 1,
        ocr: {
          schoolName: '草花小',
          className: '1組',
          name: '山田太郎',
          transferAmount: 10000,
          actualPaidAmount: 10000,
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    ).payment;

    const held = holdPayment(db, dataDir, {
      paymentId: p.id,
      schoolId,
      studentId: s1,
      paidAmount: 10000,
      paymentDate: '2026-11-28',
      memo: '要再確認',
      reviewReason: '保留中',
    });
    expect(held.status).toBe('NEEDS_REVIEW');
    expect(held.memo).toBe('要再確認');

    ignorePayment(db, p.id, '重複ページ');
    const items = listReviewItems(db, { fiscal_year: 2026, statuses: ['IGNORED'] });
    expect(items).toHaveLength(1);
    expect(items[0].memo).toBe('重複ページ');
  });

  it('searchStudents は異体字・かな・部分一致で検索できる', () => {
    expect(searchStudents(db, 2026, schoolId, '高橋')[0].id).toBe(s2);
    expect(searchStudents(db, 2026, schoolId, 'やまだ')[0].id).toBe(s1);
    expect(searchStudents(db, 2026, schoolId, '2-5')[0].id).toBe(s2);
  });

  it('未承認伝票の単体削除でDB・クロップ画像を削除し、PDFは全ページ削除後に消える', () => {
    const pdfRel = 'pdfs/2026/20261128/shared.pdf';
    const pdfAbs = path.join(dataDir, pdfRel);
    fs.mkdirSync(path.dirname(pdfAbs), { recursive: true });
    fs.writeFileSync(pdfAbs, Buffer.from('%PDF-1.4 dummy'));

    const p1 = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: pdfRel,
        pdfPageNo: 1,
        cropNameDataUrl: DUMMY_JPEG,
        cropAmountDataUrl: DUMMY_JPEG,
        ocr: {
          schoolName: '草花小',
          className: '1組',
          name: '山田太郎',
          transferAmount: 10000,
          actualPaidAmount: 10000,
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    ).payment;

    const p2 = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: pdfRel,
        pdfPageNo: 2,
        cropNameDataUrl: DUMMY_JPEG,
        cropAmountDataUrl: DUMMY_JPEG,
        ocr: {
          schoolName: '草花小',
          className: '2組',
          name: '高橋花子',
          transferAmount: 10000,
          actualPaidAmount: 9000,
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    ).payment;

    expect(fs.existsSync(path.join(dataDir, p1.crop_name_path!))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, p1.crop_amount_path!))).toBe(true);

    // 1件目削除: p1の画像は消え、p2が残るため共有PDFは残る
    const res1 = deletePendingPayment(db, dataDir, p1.id);
    expect(res1.deleted).toBe(true);
    expect(getPayment(db, p1.id)).toBeUndefined();
    expect(fs.existsSync(path.join(dataDir, p1.crop_name_path!))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, p1.crop_amount_path!))).toBe(false);
    expect(fs.existsSync(pdfAbs)).toBe(true);

    // 最後の1件削除: p2の画像と共有PDFも削除される
    const res2 = deletePendingPayment(db, dataDir, p2.id);
    expect(res2.deleted).toBe(true);
    expect(getPayment(db, p2.id)).toBeUndefined();
    expect(fs.existsSync(path.join(dataDir, p2.crop_name_path!))).toBe(false);
    expect(fs.existsSync(pdfAbs)).toBe(false);
  });

  it('承認済み伝票は単体削除できず、一括削除でも保護される', () => {
    const approvedPdfRel = 'pdfs/2026/20261128/approved.pdf';
    const approvedPdfAbs = path.join(dataDir, approvedPdfRel);
    fs.mkdirSync(path.dirname(approvedPdfAbs), { recursive: true });
    fs.writeFileSync(approvedPdfAbs, Buffer.from('%PDF-1.4 approved'));

    const pApproved = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: approvedPdfRel,
        pdfPageNo: 1,
        cropNameDataUrl: DUMMY_JPEG,
        cropAmountDataUrl: DUMMY_JPEG,
        ocr: {
          schoolName: '草花小',
          className: '1組',
          name: '山田太郎',
          transferAmount: 10000,
          actualPaidAmount: 10000,
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    ).payment;

    approvePayment(db, dataDir, {
      paymentId: pApproved.id,
      schoolId,
      studentId: s1,
      paidAmount: 10000,
      paymentDate: '2026-11-28',
      memo: null,
    });

    const pPending = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: null,
        pdfPageNo: 1,
        cropNameDataUrl: DUMMY_JPEG,
        cropAmountDataUrl: DUMMY_JPEG,
        ocr: {
          schoolName: '不明学校',
          className: '',
          name: '未登録 生徒',
          transferAmount: 10000,
          actualPaidAmount: 10000,
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    ).payment;

    expect(() => deletePendingPayment(db, dataDir, pApproved.id)).toThrow('承認済みの伝票は削除できません');
    expect(getPayment(db, pApproved.id)?.status).toBe('APPROVED');

    const bulkRes = deletePendingPayments(db, dataDir, [pApproved.id, pPending.id]);
    expect(bulkRes.deletedCount).toBe(1);
    expect(getPayment(db, pPending.id)).toBeUndefined();
    expect(getPayment(db, pApproved.id)?.status).toBe('APPROVED');
    expect(fs.existsSync(path.join(dataDir, pApproved.crop_name_path!))).toBe(true);
    expect(fs.existsSync(approvedPdfAbs)).toBe(true);
  });
});
