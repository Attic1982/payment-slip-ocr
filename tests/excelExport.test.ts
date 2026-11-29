import fs from 'fs';
import os from 'os';
import path from 'path';
import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type DB } from '../electron/db/connection';
import { insertPayment, upsertSchool, upsertStudent } from '../electron/db/repo';
import {
  buildSchoolExcelWorkbook,
  exportSchoolExcelToFile,
  makeSafeSheetName,
} from '../electron/services/excelExport';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-excel-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('excelExport', () => {
  let db: DB;
  let schoolId: number;

  beforeEach(() => {
    db = openDatabase(':memory:');
    schoolId = upsertSchool(db, {
      school_code: 'S001',
      name: '草花小学校',
      short_names: '草花小',
      default_amount: 10000,
    });

    // 1組: 1番=入金済(10000), 2番=未納
    const s1 = upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '1',
      class_order: 1,
      attendance_no: 1,
      name: '東 虎次郎',
      kana: 'あずま こじろう',
      memo: '兄弟あり',
    }).id;
    upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '1',
      class_order: 1,
      attendance_no: 2,
      name: '伊東 律香',
      kana: 'いとう りつか',
    });

    // 2組: 1番=過不足あり(分割 6000 + 3000 = 9000, 差額 -1000), 2番=未承認のみ(集計は未納扱い)
    const s3 = upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '2',
      class_order: 2,
      attendance_no: 1,
      name: '阿久津 悠那',
      kana: 'あくつ はるな',
    }).id;
    const s4 = upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '2',
      class_order: 2,
      attendance_no: 2,
      name: '浅里 さくら',
    }).id;

    // 特別支援学級: 入金済(個別予定額 8000)
    const s5 = upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: 'ふたば学級',
      class_order: 3,
      attendance_no: 1,
      name: '小金 朋樹',
      expected_amount: 8000,
    }).id;

    const basePay = {
      fiscal_year: 2026,
      school_id: schoolId,
      ocr_school_name: '草花小',
      ocr_class_text: null,
      ocr_amount: 10000,
      ocr_billed_amount: 10000,
      ocr_payment_date: 'R8.11.10',
      pdf_path: null,
      pdf_page_no: null,
      crop_name_path: null,
      crop_amount_path: null,
      review_reason: null,
    };

    // s1: 承認済み入金
    insertPayment(db, {
      ...basePay,
      student_id: s1,
      ocr_name: '東虎次郎',
      paid_amount: 10000,
      payment_date: '2026-11-10',
      status: 'APPROVED',
      memo: '完了',
      approved_at: '2026-11-10 10:00:00',
    });

    // s3: 承認済み2回分割
    insertPayment(db, {
      ...basePay,
      student_id: s3,
      ocr_name: '阿久津 保護者',
      paid_amount: 6000,
      payment_date: '2026-11-05',
      status: 'APPROVED',
      memo: '1回目',
      approved_at: '2026-11-05 10:00:00',
    });
    insertPayment(db, {
      ...basePay,
      student_id: s3,
      ocr_name: '阿久津悠那',
      paid_amount: 3000,
      payment_date: '2026-11-12',
      status: 'APPROVED',
      memo: '2回目',
      approved_at: '2026-11-12 10:00:00',
    });

    // s4: AUTO_MATCH（未承認なので集計に含めない）
    insertPayment(db, {
      ...basePay,
      student_id: s4,
      ocr_name: '浅里さくら',
      paid_amount: 10000,
      payment_date: '2026-11-15',
      status: 'AUTO_MATCH',
      memo: null,
    });

    // s5: 承認済み
    insertPayment(db, {
      ...basePay,
      student_id: s5,
      ocr_name: '小金朋樹',
      ocr_billed_amount: 8000,
      paid_amount: 8000,
      payment_date: '2026-11-18',
      status: 'APPROVED',
      memo: null,
      approved_at: '2026-11-18 10:00:00',
    });
  });

  it('シート構成（集計 + class_order順のクラス別シート）と集計値が正しい', async () => {
    const { workbook, schoolName, studentCount, sheetCount } = await buildSchoolExcelWorkbook(
      db,
      2026,
      schoolId,
      [],
    );

    expect(schoolName).toBe('草花小学校');
    expect(studentCount).toBe(5);
    expect(sheetCount).toBe(4);
    expect(workbook.worksheets.map((w) => w.name)).toEqual(['集計', '1組', '2組', 'ふたば学級']);

    const sum = workbook.getWorksheet('集計')!;
    // 4行目がヘッダー、5〜7行目が各クラス、8行目が合計
    expect(sum.getRow(5).values).toEqual([undefined, '1組', 2, 1, 1, 0, 0.5, 20000, 10000, -10000]);
    expect(sum.getRow(6).values).toEqual([undefined, '2組', 2, 0, 1, 1, 0, 20000, 9000, -11000]);
    expect(sum.getRow(7).values).toEqual([undefined, 'ふたば学級', 1, 1, 0, 0, 1, 8000, 8000, 0]);
    expect(sum.getRow(8).values).toEqual([undefined, '合計', 5, 2, 2, 1, 0.4, 48000, 27000, -21000]);
  });

  it('クラス別シートの基本8列と未納・過不足・分割入金の表現が正しい', async () => {
    const { workbook } = await buildSchoolExcelWorkbook(db, 2026, schoolId, []);

    const c1 = workbook.getWorksheet('1組')!;
    expect(c1.getRow(1).values).toEqual([
      undefined,
      '出席番号',
      '生徒氏名',
      '振込予定額',
      '実際の振込額',
      '差額',
      'ステータス',
      '振込日',
      '備考',
    ]);
    // 1番: 入金済
    expect(c1.getRow(2).values).toEqual([
      undefined,
      1,
      '東 虎次郎',
      10000,
      10000,
      0,
      '入金済',
      '2026-11-10',
      '兄弟あり / 完了',
    ]);
    // 2番: 未納（実入金額・差額は空）
    expect(c1.getRow(3).values).toEqual([
      undefined,
      2,
      '伊東 律香',
      10000,
      undefined,
      undefined,
      '未納',
      '',
      '',
    ]);

    const c2 = workbook.getWorksheet('2組')!;
    // 1番: 分割合算 9000 / 差額 -1000 / 最新振込日 2026-11-12
    expect(c2.getRow(2).values).toEqual([
      undefined,
      1,
      '阿久津 悠那',
      10000,
      9000,
      -1000,
      '過不足あり',
      '2026-11-12',
      '1回目 / 2回目',
    ]);
    // 2番: AUTO_MATCHのみ → 未納扱い
    expect(c2.getRow(3).getCell(6).value).toBe('未納');
  });

  it('設定で指定した追加列が9列目以降に出力される', async () => {
    const { workbook } = await buildSchoolExcelWorkbook(db, 2026, schoolId, [
      'kana',
      'class_name',
      'payment_count',
      'student_memo',
      'ocr_name',
      'ocr_billed_amount',
    ]);

    const c1 = workbook.getWorksheet('1組')!;
    expect(c1.getRow(1).values).toEqual([
      undefined,
      '出席番号',
      '生徒氏名',
      '振込予定額',
      '実際の振込額',
      '差額',
      'ステータス',
      '振込日',
      '備考',
      'ふりがな',
      'クラス名',
      '入金回数',
      '生徒備考',
      'OCR読取氏名',
      'OCR請求額',
    ]);
    expect(c1.getRow(2).values).toEqual([
      undefined,
      1,
      '東 虎次郎',
      10000,
      10000,
      0,
      '入金済',
      '2026-11-10',
      '兄弟あり / 完了',
      'あずま こじろう',
      '1組',
      1,
      '兄弟あり',
      '東虎次郎',
      10000,
    ]);
  });

  it('exportSchoolExcelToFile で .xlsx を書き出して再読込できる', async () => {
    const dir = makeTmpDir();
    const outPath = path.join(dir, 'out', '草花小.xlsx');
    const res = await exportSchoolExcelToFile(db, 2026, schoolId, ['kana'], outPath);
    expect(fs.existsSync(res.outputPath)).toBe(true);

    const readWb = new ExcelJS.Workbook();
    await readWb.xlsx.readFile(outPath);
    expect(readWb.worksheets.map((w) => w.name)).toEqual(['集計', '1組', '2組', 'ふたば学級']);
  });

  it('makeSafeSheetName は禁止文字・31文字超過・重複を安全に回避する', () => {
    const used = new Set<string>(['集計']);
    expect(makeSafeSheetName('集計', used)).toBe('集計_');
    expect(makeSafeSheetName('1:2/3?*', used)).toBe('1_2_3__');
    const long1 = makeSafeSheetName('あ'.repeat(40), used);
    const long2 = makeSafeSheetName('あ'.repeat(40), used);
    expect(long1.length).toBeLessThanOrEqual(31);
    expect(long2.length).toBeLessThanOrEqual(31);
    expect(long1).not.toBe(long2);
  });

  it('出力時に任意の列だけを都度選択して書き出すと列ズレせず書式・色分けも適用される', async () => {
    const { workbook } = await buildSchoolExcelWorkbook(db, 2026, schoolId, [
      'attendance_no',
      'student_name',
      'payment_status',
      'kana',
    ]);

    const c1 = workbook.getWorksheet('1組')!;
    expect(c1.getRow(1).values).toEqual([undefined, '出席番号', '生徒氏名', 'ステータス', 'ふりがな']);
    expect(c1.getRow(2).values).toEqual([undefined, 1, '東 虎次郎', '入金済', 'あずま こじろう']);
    // 3列目がステータスなので薄緑の塗りつぶしが付いていること
    const statusCell = c1.getRow(2).getCell(3);
    expect(statusCell.fill).toMatchObject({ fgColor: { argb: 'FFD1FAE5' } });
  });
});
