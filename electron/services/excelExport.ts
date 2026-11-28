/**
 * シンプルExcel出力（画像なし・軽量テキストデータ）
 *
 * シート構成:
 *   1. 「集計」シート: クラス別の対象人数、入金済、未納、過不足件数、入金率（＋合計行）
 *   2. クラス別シート（class_order 順）:
 *      基本8列: 出席番号 / 生徒氏名 / 振込予定額 / 実際の振込額 / 差額 / ステータス / 振込日 / 備考
 *      ＋ 設定で選ばれた追加列（ふりがな / クラス名 / 入金回数 / 生徒備考 / OCR読取氏名 / OCR請求額）
 */
import fs from 'fs';
import path from 'path';
import ExcelJS from 'exceljs';
import type { DB } from '../db/connection';
import { getSchool, getStudentSummary } from '../db/repo';
import type { ExcelExtraColumn, StudentPaymentSummary } from '../../src/shared/types';

interface ExtraPaymentMeta {
  ocr_names: string | null;
  ocr_billed_amount: number | null;
}

/** 承認済み入金から追加列用のOCR情報（OCR読取氏名・OCR請求額）を生徒単位で取得 */
function getApprovedOcrMetaByStudent(
  db: DB,
  fiscalYear: number,
  schoolId: number,
): Map<number, ExtraPaymentMeta> {
  const rows = db
    .prepare(
      `SELECT student_id,
              GROUP_CONCAT(NULLIF(ocr_name, ''), ' / ') AS ocr_names,
              MAX(ocr_billed_amount)                    AS ocr_billed_amount
       FROM payments
       WHERE fiscal_year = ? AND school_id = ? AND status = 'APPROVED' AND student_id IS NOT NULL
       GROUP BY student_id`,
    )
    .all(fiscalYear, schoolId) as unknown as {
    student_id: number;
    ocr_names: string | null;
    ocr_billed_amount: number | null;
  }[];

  const map = new Map<number, ExtraPaymentMeta>();
  for (const r of rows) {
    map.set(Number(r.student_id), {
      ocr_names: r.ocr_names ?? null,
      ocr_billed_amount: r.ocr_billed_amount !== null ? Number(r.ocr_billed_amount) : null,
    });
  }
  return map;
}

/** クラス名を表示用ラベルに変換（数字のみなら「1組」、それ以外はそのまま） */
export function formatClassLabel(className: string): string {
  return /^\d+$/u.test(className) ? `${className}組` : className;
}

/** Excelシート名として安全な名称に変換（禁止文字除去・31文字以内・重複回避） */
export function makeSafeSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = raw.replace(/[:\\/?*[\]]/gu, '_').trim() || 'クラス';
  let base = cleaned.slice(0, 31);
  if (base === '集計') base = `${base}_`.slice(0, 31);
  let candidate = base;
  let seq = 2;
  while (usedNames.has(candidate)) {
    const suffix = `_${seq}`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    seq += 1;
  }
  usedNames.add(candidate);
  return candidate;
}

const EXTRA_COLUMN_DEF: Record<
  ExcelExtraColumn,
  {
    header: string;
    width: number;
    numFmt?: string;
    alignment?: Partial<ExcelJS.Alignment>;
    getValue: (row: StudentPaymentSummary, meta?: ExtraPaymentMeta) => string | number | null;
  }
> = {
  kana: {
    header: 'ふりがな',
    width: 18,
    getValue: (r) => r.kana ?? '',
  },
  class_name: {
    header: 'クラス名',
    width: 12,
    getValue: (r) => formatClassLabel(r.class_name),
  },
  payment_count: {
    header: '入金回数',
    width: 10,
    numFmt: '#,##0',
    alignment: { horizontal: 'right' },
    getValue: (r) => r.payment_count,
  },
  student_memo: {
    header: '生徒備考',
    width: 22,
    getValue: (r) => r.memo ?? '',
  },
  ocr_name: {
    header: 'OCR読取氏名',
    width: 18,
    getValue: (_r, m) => m?.ocr_names ?? '',
  },
  ocr_billed_amount: {
    header: 'OCR請求額',
    width: 14,
    numFmt: '#,##0',
    alignment: { horizontal: 'right' },
    getValue: (_r, m) => m?.ocr_billed_amount ?? null,
  },
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
};

function styleHeaderRow(row: ExcelJS.Row) {
  row.font = { name: 'Meiryo UI', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  row.alignment = { vertical: 'middle', horizontal: 'center' };
  row.height = 24;
  row.eachCell((cell) => {
    cell.border = THIN_BORDER;
  });
}

function applySummaryRowStyle(row: ExcelJS.Row) {
  row.eachCell((cell, col) => {
    cell.border = THIN_BORDER;
    if (col >= 2 && col <= 5) cell.numFmt = '#,##0';
    if (col === 6) cell.numFmt = '0.0%';
    if (col === 7 || col === 8) cell.numFmt = '#,##0';
    if (col === 9) cell.numFmt = '+#,##0;-#,##0;0';
  });
}

/**
 * 対象学校のシンプルExcelワークブックを構築して返す。
 */
export async function buildSchoolExcelWorkbook(
  db: DB,
  fiscalYear: number,
  schoolId: number,
  extraColumns: ExcelExtraColumn[] = [],
): Promise<{ workbook: ExcelJS.Workbook; schoolName: string; studentCount: number; sheetCount: number }> {
  const school = getSchool(db, schoolId);
  if (!school) {
    throw new Error(`学校 ID=${schoolId} が見つかりません`);
  }

  const rows = getStudentSummary(db, fiscalYear, schoolId);
  const needsOcrMeta = extraColumns.includes('ocr_name') || extraColumns.includes('ocr_billed_amount');
  const ocrMetaMap = needsOcrMeta
    ? getApprovedOcrMetaByStudent(db, fiscalYear, schoolId)
    : new Map<number, ExtraPaymentMeta>();

  // クラスごとにグルーピング（SQLは class_order, class_name, attendance_no 順）
  const classGroups = new Map<string, { className: string; classOrder: number; rows: StudentPaymentSummary[] }>();
  for (const r of rows) {
    let g = classGroups.get(r.class_name);
    if (!g) {
      g = { className: r.class_name, classOrder: r.class_order, rows: [] };
      classGroups.set(r.class_name, g);
    }
    g.rows.push(r);
  }
  const orderedGroups = [...classGroups.values()].sort(
    (a, b) => a.classOrder - b.classOrder || a.className.localeCompare(b.className, 'ja'),
  );

  const wb = new ExcelJS.Workbook();
  wb.creator = '振込OCR Ver2.0';
  wb.created = new Date();

  const usedSheetNames = new Set<string>(['集計']);

  // =================================================================
  // 1. 「集計」シート
  // =================================================================
  const sumSheet = wb.addWorksheet('集計', {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  sumSheet.mergeCells('A1:I1');
  const titleCell = sumSheet.getCell('A1');
  titleCell.value = `${school.name}（${school.school_code}） ${fiscalYear}年度 振込集計表`;
  titleCell.font = { name: 'Meiryo UI', size: 13, bold: true, color: { argb: 'FF0F172A' } };
  sumSheet.getRow(1).height = 26;

  sumSheet.mergeCells('A2:I2');
  const subCell = sumSheet.getCell('A2');
  subCell.value = `出力日時: ${new Date().toLocaleString('ja-JP')}`;
  subCell.font = { name: 'Meiryo UI', size: 9, color: { argb: 'FF64748B' } };

  sumSheet.columns = [
    { key: 'class_label', width: 16 },
    { key: 'student_count', width: 12 },
    { key: 'paid_count', width: 12 },
    { key: 'unpaid_count', width: 12 },
    { key: 'mismatch_count', width: 14 },
    { key: 'paid_rate', width: 12 },
    { key: 'expected_total', width: 16 },
    { key: 'paid_total', width: 16 },
    { key: 'diff_total', width: 16 },
  ];

  const sumHeader = sumSheet.getRow(4);
  sumHeader.values = [
    'クラス',
    '対象人数',
    '入金済',
    '未納',
    '過不足件数',
    '入金率',
    '振込予定額計',
    '実入金額計',
    '差額計',
  ];
  styleHeaderRow(sumHeader);

  let totalStudents = 0;
  let totalPaidCnt = 0;
  let totalUnpaidCnt = 0;
  let totalMismatchCnt = 0;
  let totalExpectedAmt = 0;
  let totalPaidAmt = 0;

  for (const g of orderedGroups) {
    const cnt = g.rows.length;
    const paidCnt = g.rows.filter((r) => r.payment_status === '入金済').length;
    const unpaidCnt = g.rows.filter((r) => r.payment_status === '未納').length;
    const mismatchCnt = g.rows.filter((r) => r.payment_status === '過不足あり').length;
    const rate = cnt > 0 ? paidCnt / cnt : 0;
    const expAmt = g.rows.reduce((acc, r) => acc + (r.expected_amount ?? 0), 0);
    const paidAmt = g.rows.reduce((acc, r) => acc + r.total_paid, 0);
    const diffAmt = paidAmt - expAmt;

    totalStudents += cnt;
    totalPaidCnt += paidCnt;
    totalUnpaidCnt += unpaidCnt;
    totalMismatchCnt += mismatchCnt;
    totalExpectedAmt += expAmt;
    totalPaidAmt += paidAmt;

    const row = sumSheet.addRow([
      formatClassLabel(g.className),
      cnt,
      paidCnt,
      unpaidCnt,
      mismatchCnt,
      rate,
      expAmt,
      paidAmt,
      diffAmt,
    ]);
    row.font = { name: 'Meiryo UI', size: 10 };
    row.height = 20;
    applySummaryRowStyle(row);
  }

  const totalRate = totalStudents > 0 ? totalPaidCnt / totalStudents : 0;
  const totalRow = sumSheet.addRow([
    '合計',
    totalStudents,
    totalPaidCnt,
    totalUnpaidCnt,
    totalMismatchCnt,
    totalRate,
    totalExpectedAmt,
    totalPaidAmt,
    totalPaidAmt - totalExpectedAmt,
  ]);
  totalRow.font = { name: 'Meiryo UI', size: 10, bold: true };
  totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  totalRow.height = 22;
  applySummaryRowStyle(totalRow);

  // =================================================================
  // 2. クラス別シート（class_order 順）
  // =================================================================
  const baseHeaders = [
    { header: '出席番号', width: 10 },
    { header: '生徒氏名', width: 18 },
    { header: '振込予定額', width: 14 },
    { header: '実際の振込額', width: 14 },
    { header: '差額', width: 12 },
    { header: 'ステータス', width: 13 },
    { header: '振込日', width: 14 },
    { header: '備考', width: 28 },
  ];

  const activeExtras = extraColumns.filter((c) => c in EXTRA_COLUMN_DEF);

  for (const g of orderedGroups) {
    const sheetName = makeSafeSheetName(formatClassLabel(g.className), usedSheetNames);
    const ws = wb.addWorksheet(sheetName, {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    const allCols = [
      ...baseHeaders,
      ...activeExtras.map((c) => ({ header: EXTRA_COLUMN_DEF[c].header, width: EXTRA_COLUMN_DEF[c].width })),
    ];
    ws.columns = allCols.map((c) => ({ width: c.width }));

    const hdr = ws.getRow(1);
    hdr.values = allCols.map((c) => c.header);
    styleHeaderRow(hdr);

    for (const r of g.rows) {
      const mergedMemo = [r.memo, r.payment_memos].filter(Boolean).join(' / ');
      const meta = ocrMetaMap.get(r.student_id);
      const baseValues: (string | number | null)[] = [
        r.attendance_no,
        r.name,
        r.expected_amount,
        r.payment_count > 0 ? r.total_paid : null,
        r.payment_count > 0 && r.expected_amount !== null ? r.diff_amount : null,
        r.payment_status,
        r.latest_payment_date ?? '',
        mergedMemo,
      ];
      const extraValues = activeExtras.map((c) => EXTRA_COLUMN_DEF[c].getValue(r, meta));
      const row = ws.addRow([...baseValues, ...extraValues]);
      row.font = { name: 'Meiryo UI', size: 10 };
      row.height = 20;

      row.eachCell({ includeEmpty: true }, (cell, col) => {
        cell.border = THIN_BORDER;
        if (col === 1) {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          cell.numFmt = '0';
        } else if (col === 3 || col === 4) {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          cell.numFmt = '#,##0';
        } else if (col === 5) {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          cell.numFmt = '+#,##0;-#,##0;0';
        } else if (col === 6) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
          if (r.payment_status === '入金済') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
            cell.font = { name: 'Meiryo UI', size: 10, bold: true, color: { argb: 'FF065F46' } };
          } else if (r.payment_status === '過不足あり') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFEDD5' } };
            cell.font = { name: 'Meiryo UI', size: 10, bold: true, color: { argb: 'FF9A3412' } };
          } else {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
            cell.font = { name: 'Meiryo UI', size: 10, color: { argb: 'FF475569' } };
          }
        } else if (col === 7) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else if (col > 8) {
          const def = EXTRA_COLUMN_DEF[activeExtras[col - 9]];
          if (def?.numFmt) cell.numFmt = def.numFmt;
          if (def?.alignment) cell.alignment = { vertical: 'middle', ...def.alignment };
        }
      });
    }

    const lastColLetter = ws.getColumn(allCols.length).letter;
    ws.autoFilter = `A1:${lastColLetter}${Math.max(1, g.rows.length + 1)}`;
  }

  return {
    workbook: wb,
    schoolName: school.name,
    studentCount: rows.length,
    sheetCount: wb.worksheets.length,
  };
}

/** ファイルへ書き出す */
export async function exportSchoolExcelToFile(
  db: DB,
  fiscalYear: number,
  schoolId: number,
  extraColumns: ExcelExtraColumn[],
  outputPath: string,
): Promise<{ outputPath: string; schoolName: string; studentCount: number; sheetCount: number }> {
  const { workbook, schoolName, studentCount, sheetCount } = await buildSchoolExcelWorkbook(
    db,
    fiscalYear,
    schoolId,
    extraColumns,
  );
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  await workbook.xlsx.writeFile(outputPath);
  return { outputPath, schoolName, studentCount, sheetCount };
}
