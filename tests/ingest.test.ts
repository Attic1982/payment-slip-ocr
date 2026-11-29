import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../electron/db/connection';
import {
  addAlias,
  getPayment,
  insertPayment,
  listSchools,
  updateSchool,
  upsertSchool,
  upsertStudent,
} from '../electron/db/repo';
import {
  ingestPaymentPage,
  movePaymentImagesToSchool,
  reconcilePendingPayments,
  savePdfToDataDir,
} from '../electron/services/ingest';

const DUMMY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-ingest-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('ingest pipeline', () => {
  let db: DB;
  let dataDir: string;
  let schoolId: number;
  let school2Id: number;
  let studentId: number;

  beforeEach(() => {
    db = openDatabase(':memory:');
    dataDir = makeTmpDir();
    schoolId = upsertSchool(db, {
      school_code: 'S001',
      name: '立川第二中学校',
      short_names: '立川二中,立二中',
      default_amount: 12000,
    });
    school2Id = upsertSchool(db, {
      school_code: 'S002',
      name: '草花小学校',
      short_names: '草花小',
      default_amount: 10000,
    });
    studentId = upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '2',
      class_order: 2,
      attendance_no: 1,
      name: '山田 太郎',
    }).id;
  });

  it('savePdfToDataDir は相対パスで保存し、同名ファイルは連番で衝突回避する', () => {
    const p1 = savePdfToDataDir(dataDir, 2026, '読み取りテスト.pdf', Buffer.from('%PDF-1.4'), '2026-11-28');
    const p2 = savePdfToDataDir(dataDir, 2026, '読み取りテスト.pdf', Buffer.from('%PDF-1.4'), '2026-11-28');
    expect(p1).toBe('pdfs/2026/20261128/読み取りテスト.pdf');
    expect(p2).toBe('pdfs/2026/20261128/読み取りテスト_1.pdf');
    expect(fs.existsSync(path.join(dataDir, p1))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, p2))).toBe(true);
  });

  it('Tier1完全一致・差額0・初回・妥当な振込日 → AUTO_MATCH & 学校フォルダに画像保存', () => {
    const res = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: 'pdfs/2026/20261128/test.pdf',
        pdfPageNo: 1,
        cropNameDataUrl: DUMMY_JPEG,
        cropAmountDataUrl: DUMMY_JPEG,
        ocr: {
          schoolName: '立二中',
          className: '3年2組',
          name: '山田太郎様',
          transferAmount: 12000,
          actualPaidAmount: 12000,
          paymentDate: 'R8.11.28',
        },
      },
      '2026-11-28',
    );

    expect(res.payment.status).toBe('AUTO_MATCH');
    expect(res.payment.school_id).toBe(schoolId);
    expect(res.payment.student_id).toBe(studentId);
    expect(res.payment.paid_amount).toBe(12000);
    expect(res.payment.ocr_billed_amount).toBe(12000);
    expect(res.payment.payment_date).toBe('2026-11-28');
    expect(res.payment.crop_name_path).toBe(`images/2026/S001/${res.payment.id}_name.jpg`);
    expect(res.payment.crop_amount_path).toBe(`images/2026/S001/${res.payment.id}_amount.jpg`);
    expect(fs.existsSync(path.join(dataDir, res.payment.crop_name_path!))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, res.payment.crop_amount_path!))).toBe(true);
  });

  it('同一生徒への2件目の取込は既入金ありとして NEEDS_REVIEW になる', () => {
    const input = {
      fiscalYear: 2026,
      pdfPath: 'pdfs/2026/20261128/test.pdf',
      pdfPageNo: 1,
      ocr: {
        schoolName: '立川第二中学校',
        className: '2組',
        name: '山田 太郎',
        transferAmount: 12000,
        actualPaidAmount: 12000,
        paymentDate: '2026/11/28',
      },
    };
    const first = ingestPaymentPage(db, dataDir, input, '2026-11-28');
    expect(first.payment.status).toBe('AUTO_MATCH');

    const second = ingestPaymentPage(db, dataDir, { ...input, pdfPageNo: 2 }, '2026-11-28');
    expect(second.payment.status).toBe('NEEDS_REVIEW');
    expect(second.payment.review_reason).toContain('既入金あり');
  });

  it('別名辞書にヒットした場合は Tier2 として NEEDS_REVIEW で候補が紐づく', () => {
    addAlias(db, studentId, '山田 一男');
    const res = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: null,
        pdfPageNo: 1,
        ocr: {
          schoolName: '立川二中',
          className: '',
          name: '山田 一男',
          transferAmount: 12000,
          actualPaidAmount: 12000,
          paymentDate: '2026-11-28',
        },
      },
      '2026-11-28',
    );
    expect(res.payment.status).toBe('NEEDS_REVIEW');
    expect(res.payment.student_id).toBe(studentId);
    expect(res.matchTier).toBe(2);
    expect(res.payment.review_reason).toContain('別名辞書');
  });

  it('学校不明の伝票は _unassigned に画像保存され、学校確定時に学校フォルダへ移動できる', () => {
    const res = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: 'pdfs/2026/20261128/unknown.pdf',
        pdfPageNo: 1,
        cropNameDataUrl: DUMMY_JPEG,
        cropAmountDataUrl: DUMMY_JPEG,
        ocr: {
          schoolName: '不明な学校',
          className: '1組',
          name: '謎 太郎',
          transferAmount: 10000,
          actualPaidAmount: 10000,
          paymentDate: null,
        },
      },
      '2026-11-28',
    );

    expect(res.payment.status).toBe('NEEDS_REVIEW');
    expect(res.payment.school_id).toBeNull();
    expect(res.payment.crop_name_path).toBe(`images/2026/_unassigned/${res.payment.id}_name.jpg`);
    expect(res.payment.review_reason).toContain('学校不明');
    expect(res.payment.review_reason).toContain('振込日不明');

    const moved = movePaymentImagesToSchool(db, dataDir, res.payment.id, school2Id);
    expect(moved.crop_name_path).toBe(`images/2026/S002/${res.payment.id}_name.jpg`);
    expect(moved.crop_amount_path).toBe(`images/2026/S002/${res.payment.id}_amount.jpg`);
    expect(fs.existsSync(path.join(dataDir, moved.crop_name_path!))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, `images/2026/_unassigned/${res.payment.id}_name.jpg`))).toBe(false);

    const updated = getPayment(db, res.payment.id)!;
    expect(updated.crop_name_path).toBe(moved.crop_name_path);
  });

  it('未登録の有効な学校名（印刷記載）は取込時に自動登録・紐づけされ、表記ゆれも重複登録しない', () => {
    const r1 = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: 'pdfs/2026/20261128/a.pdf',
        pdfPageNo: 1,
        cropNameDataUrl: DUMMY_JPEG,
        cropAmountDataUrl: DUMMY_JPEG,
        ocr: {
          schoolName: '[ 武蔵村山三中 ]',
          className: 'A組',
          name: '松原 司',
          transferAmount: 8360,
          actualPaidAmount: 8360,
          paymentDate: '2025-11-19',
        },
      },
      '2026-11-28',
    );

    expect(r1.payment.school_id).not.toBeNull();
    expect(r1.schoolName).toBe('武蔵村山三中');
    expect(r1.payment.crop_name_path).toBe(`images/2026/S003/${r1.payment.id}_name.jpg`);
    expect(r1.payment.review_reason).toBe('名簿不一致');

    // 表記ゆれで2枚目が来ても同じ school_id になること
    const r2 = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: 'pdfs/2026/20261128/a.pdf',
        pdfPageNo: 2,
        ocr: {
          schoolName: '武蔵村山第三中学校',
          className: '3組',
          name: '五条 悟',
          transferAmount: 8360,
          actualPaidAmount: 8360,
          paymentDate: '2025-11-19',
        },
      },
      '2026-11-28',
    );
    expect(r2.payment.school_id).toBe(r1.payment.school_id);
    expect(listSchools(db)).toHaveLength(3);
  });

  it('reconcilePendingPayments は school_id=null の既存伝票に学校を自動登録・画像移動し、名簿追加後に自動一致へ更新する', () => {
    // 先に _unassigned で school_id=null の伝票が作られていたケース
    fs.mkdirSync(path.join(dataDir, 'images', '2026', '_unassigned'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'images', '2026', '_unassigned', '99_name.jpg'), 'dummy');
    const pid = insertPayment(db, {
      fiscal_year: 2026,
      school_id: null,
      student_id: null,
      ocr_school_name: '羽村東小学校',
      ocr_class_text: '2組',
      ocr_name: '高橋 栞',
      ocr_amount: 8360,
      ocr_billed_amount: 8360,
      ocr_payment_date: '2025-11-18',
      paid_amount: 8360,
      payment_date: '2025-11-18',
      pdf_path: 'pdfs/2026/20261128/test.pdf',
      pdf_page_no: 7,
      crop_name_path: 'images/2026/_unassigned/99_name.jpg',
      crop_amount_path: null,
      status: 'NEEDS_REVIEW',
      review_reason: '学校不明',
      memo: null,
    });
    // ファイル名も paymentId に合わせておく
    fs.renameSync(
      path.join(dataDir, 'images', '2026', '_unassigned', '99_name.jpg'),
      path.join(dataDir, 'images', '2026', '_unassigned', `${pid}_name.jpg`),
    );
    db.prepare('UPDATE payments SET crop_name_path = ? WHERE id = ?').run(
      `images/2026/_unassigned/${pid}_name.jpg`,
      pid,
    );

    const r1 = reconcilePendingPayments(db, dataDir, 2026, '2026-11-28');
    expect(r1.schoolsCreated).toBe(1);
    expect(r1.updatedCount).toBe(1);

    const afterSchool = getPayment(db, pid)!;
    expect(afterSchool.school_id).not.toBeNull();
    expect(afterSchool.crop_name_path).toBe(`images/2026/S003/${pid}_name.jpg`);
    expect(fs.existsSync(path.join(dataDir, `images/2026/S003/${pid}_name.jpg`))).toBe(true);

    // その後、学校に既定金額と名簿を登録して氏名再照合すると AUTO_MATCH になる
    updateSchool(db, afterSchool.school_id!, { default_amount: 8360 });
    const sid = upsertStudent(db, {
      fiscal_year: 2026,
      school_id: afterSchool.school_id!,
      class_name: '2',
      class_order: 2,
      attendance_no: 1,
      name: '髙橋 栞',
    }).id;

    const r2 = reconcilePendingPayments(db, dataDir, 2026, '2026-11-28');
    expect(r2.autoMatchedCount).toBe(1);
    const afterRoster = getPayment(db, pid)!;
    expect(afterRoster.student_id).toBe(sid);
    expect(afterRoster.status).toBe('AUTO_MATCH');
    expect(afterRoster.review_reason).toBeNull();
  });

  it('自動学校登録時は統一表記ルール（立川第五中学校→立川五中、昭島市立昭和中学校→昭和中）で登録される', () => {
    const r1 = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: null,
        pdfPageNo: 1,
        ocr: {
          schoolName: '立川第五中学校',
          className: '4組',
          name: '佐藤 翔太',
          transferAmount: 8360,
          actualPaidAmount: 8360,
          paymentDate: '令和 7年11月18日',
        },
      },
      '2026-11-28',
    );
    expect(r1.schoolName).toBe('立川五中');

    const r2 = ingestPaymentPage(
      db,
      dataDir,
      {
        fiscalYear: 2026,
        pdfPath: null,
        pdfPageNo: 2,
        ocr: {
          schoolName: '昭島市立昭和中学校',
          className: '1組',
          name: '田中 一郎',
          transferAmount: 8360,
          actualPaidAmount: 8360,
          paymentDate: '令和 7年11月18日',
        },
      },
      '2026-11-28',
    );
    expect(r2.schoolName).toBe('昭和中');
  });
});
