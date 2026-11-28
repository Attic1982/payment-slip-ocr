import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../electron/db/connection';
import { addAlias, getPayment, upsertSchool, upsertStudent } from '../electron/db/repo';
import {
  ingestPaymentPage,
  movePaymentImagesToSchool,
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
});
