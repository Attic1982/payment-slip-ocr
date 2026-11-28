/**
 * 名簿Excelインポート
 *
 * 対応形式（例: 草花小.xlsx「クラス名表」シート）
 *   - 1ファイル = 1校。学校名はファイル名（拡張子除く）
 *   - クラスごとに横（必要なら縦にも）ブロックが並ぶ
 *       行1: クラス名（"1組" / "ふたば学級"）
 *       行2: 担任 / 行3: 副担
 *       行4: [空] "氏名"
 *       行5〜: 出席番号, 氏名（文字間に全角スペースあり）
 */
import path from 'path';
import * as XLSX from 'xlsx';
import type { DB } from '../db/connection';
import { transaction } from '../db/connection';
import { listSchools, upsertSchool, upsertStudent } from '../db/repo';
import { extractClassNum, normalizeName, normalizeSchoolName } from '../../src/shared/normalize';

export interface ParsedStudent {
  class_name: string;
  class_label: string;
  class_order: number;
  attendance_no: number;
  name: string;
}

export interface ParsedRoster {
  students: ParsedStudent[];
  classes: { class_name: string; class_label: string; class_order: number; count: number }[];
  warnings: string[];
}

type Cell = string | number | boolean | null | undefined;

const cellText = (v: Cell): string => (v === null || v === undefined ? '' : String(v).trim());

/** 氏名の表示用整形：レイアウト用の空白を除去 */
export function cleanDisplayName(raw: string): string {
  return raw.normalize('NFKC').replace(/[\s\u3000]+/gu, '').trim();
}

/** クラス見出し → class_name（番号が取れれば番号、取れなければ学級名そのまま） */
export function toClassName(label: string): string {
  const num = extractClassNum(label);
  return num ?? label.normalize('NFKC').replace(/\s+/gu, '');
}

/** シートの2次元配列から生徒一覧を抽出する（純粋関数） */
export function parseRosterRows(rows: Cell[][]): ParsedRoster {
  const warnings: string[] = [];
  const headers: { r: number; c: number }[] = [];
  rows.forEach((row, r) =>
    row.forEach((v, c) => {
      if (cellText(v).replace(/[\s\u3000]/gu, '') === '氏名') headers.push({ r, c });
    }),
  );
  // 上から下・左から右の順でクラス順を決める
  headers.sort((a, b) => a.r - b.r || a.c - b.c);

  const students: ParsedStudent[] = [];
  const classes: ParsedRoster['classes'] = [];
  const seen = new Set<string>();

  headers.forEach((h, idx) => {
    const noCol = h.c - 1;
    // クラス見出し：「氏名」行から上に最大5行、番号列（または氏名列）で 担任/副担 以外の値を探す
    let label = '';
    for (let r = h.r - 1; r >= Math.max(0, h.r - 5) && !label; r--) {
      for (const c of [noCol, h.c]) {
        const t = cellText(rows[r]?.[c]);
        if (t && !/^(担任|副担|副担任)$/u.test(t) && !/^\s*$/u.test(t)) {
          if (c === noCol || /組|学級|クラス/u.test(t)) {
            label = t;
            break;
          }
        }
      }
    }
    if (!label) {
      label = `クラス${idx + 1}`;
      warnings.push(`${h.r + 1}行目付近のクラス名が見つからないため「${label}」としました`);
    }
    const className = toClassName(label);
    if (seen.has(className)) {
      warnings.push(`クラス「${className}」が重複しています（2つ目以降はスキップ）`);
      return;
    }
    seen.add(className);
    const classOrder = idx + 1;

    let count = 0;
    for (let r = h.r + 1; r < rows.length; r++) {
      const noRaw = rows[r]?.[noCol];
      const nameRaw = cellText(rows[r]?.[h.c]);
      // 次のブロックの見出しに到達したら終了
      if (cellText(noRaw) && !/^\d+$/u.test(cellText(noRaw).normalize('NFKC'))) break;
      if (!cellText(noRaw) && !nameRaw) continue;
      const no = Number(cellText(noRaw).normalize('NFKC'));
      const name = cleanDisplayName(nameRaw);
      if (!name || !normalizeName(name)) continue; // 空欄（欠番）
      if (!Number.isFinite(no) || no <= 0) {
        warnings.push(`${className} の「${name}」は出席番号が無いためスキップしました`);
        continue;
      }
      students.push({ class_name: className, class_label: label, class_order: classOrder, attendance_no: no, name });
      count++;
    }
    classes.push({ class_name: className, class_label: label, class_order: classOrder, count });
  });

  if (headers.length === 0) warnings.push('「氏名」見出しが見つかりませんでした');
  return { students, classes, warnings };
}

/** ワークブックから名簿シートを選んで解析（「氏名」見出しを含む最初のシート） */
export function parseRosterWorkbook(wb: XLSX.WorkBook): ParsedRoster & { sheetName: string | null } {
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[name], { header: 1, defval: null, raw: true });
    const parsed = parseRosterRows(rows);
    if (parsed.students.length > 0) return { ...parsed, sheetName: name };
  }
  return { students: [], classes: [], warnings: ['名簿データが見つかりませんでした'], sheetName: null };
}

/** ファイル名から学校名を取り出す（例: "草花小.xlsx" → "草花小", "R8_草花小_名簿.xlsx" も考慮しない＝そのまま） */
export function schoolNameFromFile(filePath: string): string {
  return path.basename(filePath, path.extname(filePath)).trim();
}

export interface ImportOptions {
  fiscalYear: number;
  /** 指定が無ければファイル名から */
  schoolName?: string;
  schoolCode?: string;
  defaultAmount?: number | null;
}

export interface ImportResult {
  file: string;
  schoolId: number;
  schoolCode: string;
  schoolName: string;
  schoolCreated: boolean;
  inserted: number;
  updated: number;
  classes: ParsedRoster['classes'];
  warnings: string[];
}

/** 次の自動採番学校コード（S001, S002, ...） */
function nextSchoolCode(db: DB): string {
  const codes = listSchools(db)
    .map((s) => /^S(\d+)$/u.exec(s.school_code)?.[1])
    .filter((x): x is string => !!x)
    .map(Number);
  const n = (codes.length ? Math.max(...codes) : 0) + 1;
  return `S${String(n).padStart(3, '0')}`;
}

/** 名簿データをDBへ登録（学校は名前で既存検索、無ければ自動登録） */
export function importRoster(db: DB, parsed: ParsedRoster, file: string, opts: ImportOptions): ImportResult {
  const schoolName = (opts.schoolName ?? schoolNameFromFile(file)).trim();
  return transaction(db, () => {
    const key = normalizeSchoolName(schoolName);
    const existing = listSchools(db).find(
      (s) =>
        (opts.schoolCode && s.school_code === opts.schoolCode) ||
        normalizeSchoolName(s.name) === key,
    );
    const schoolCode = existing?.school_code ?? opts.schoolCode ?? nextSchoolCode(db);
    const schoolId = upsertSchool(db, {
      school_code: schoolCode,
      name: existing?.name ?? schoolName,
      short_names: existing ? '' : '',
      default_amount: opts.defaultAmount ?? null,
    });

    let inserted = 0;
    let updated = 0;
    for (const s of parsed.students) {
      const r = upsertStudent(db, {
        fiscal_year: opts.fiscalYear,
        school_id: schoolId,
        class_name: s.class_name,
        class_order: s.class_order,
        attendance_no: s.attendance_no,
        name: s.name,
      });
      if (r.inserted) inserted++;
      else updated++;
    }
    return {
      file,
      schoolId,
      schoolCode,
      schoolName: existing?.name ?? schoolName,
      schoolCreated: !existing,
      inserted,
      updated,
      classes: parsed.classes,
      warnings: parsed.warnings,
    };
  });
}

/** ファイルを読み込んでインポート */
export function importRosterFile(db: DB, filePath: string, opts: ImportOptions): ImportResult {
  const wb = XLSX.readFile(filePath);
  const parsed = parseRosterWorkbook(wb);
  if (parsed.students.length === 0) {
    throw new Error(`${path.basename(filePath)}: ${parsed.warnings.join(' / ')}`);
  }
  return importRoster(db, parsed, filePath, opts);
}
