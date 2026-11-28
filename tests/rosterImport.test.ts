import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../electron/db/connection';
import { getRoster, listSchools } from '../electron/db/repo';
import {
  cleanDisplayName,
  importRoster,
  importRosterFile,
  parseRosterRows,
  toClassName,
} from '../electron/services/rosterImport';

const N = null;
// 草花小.xlsx と同じレイアウト（2クラス分を横に並べた縮小版）
const rows = [
  ['1組', N, N, N, 'ふたば学級', N, N],
  ['担任', '萩　原', N, N, '担任', '□　□', N],
  ['副担', '', N, N, '副担', '', N],
  [N, '氏名', N, N, N, '氏名', N],
  [1, '東　　　虎次郎', N, N, 1, '小　金　朋　樹', N],
  [2, '齊　藤　晴　祐', N, N, 2, '', N],
  [3, '', N, N, 3, '', N],
  [4, '中　島　　　', N, N, 4, '', N],
];

describe('parseRosterRows', () => {
  it('ブロック形式からクラス・出席番号・氏名を抽出', () => {
    const r = parseRosterRows(rows);
    expect(r.classes).toEqual([
      { class_name: '1', class_label: '1組', class_order: 1, count: 3 },
      { class_name: 'ふたば学級', class_label: 'ふたば学級', class_order: 2, count: 1 },
    ]);
    expect(r.students).toEqual([
      { class_name: '1', class_label: '1組', class_order: 1, attendance_no: 1, name: '東虎次郎' },
      { class_name: '1', class_label: '1組', class_order: 1, attendance_no: 2, name: '齊藤晴祐' },
      { class_name: '1', class_label: '1組', class_order: 1, attendance_no: 4, name: '中島' },
      { class_name: 'ふたば学級', class_label: 'ふたば学級', class_order: 2, attendance_no: 1, name: '小金朋樹' },
    ]);
    expect(r.warnings).toEqual([]);
  });

  it('縦に複数段あるブロックも上→下の順で読む', () => {
    const twoBands = [
      ...rows.map((r) => r.slice(0, 3)),
      ['2組', N, N],
      ['担任', 'x', N],
      ['副担', '', N],
      [N, '氏名', N],
      [1, '山　田　太　郎', N],
    ];
    const r = parseRosterRows(twoBands);
    expect(r.classes.map((c) => [c.class_name, c.class_order, c.count])).toEqual([
      ['1', 1, 3],
      ['2', 2, 1],
    ]);
  });

  it('ヘルパー', () => {
    expect(cleanDisplayName('佐々木　鈴　音')).toBe('佐々木鈴音');
    expect(toClassName('3組')).toBe('3');
    expect(toClassName('ふたば学級')).toBe('ふたば学級');
  });
});

describe('importRoster', () => {
  it('学校を自動登録し、norm_name を生成、再取込は更新扱い', () => {
    const db = openDatabase(':memory:');
    const parsed = parseRosterRows(rows);
    const r1 = importRoster(db, parsed, 'C:/x/草花小.xlsx', { fiscalYear: 2026, defaultAmount: 12000 });
    expect(r1).toMatchObject({ schoolCode: 'S001', schoolName: '草花小', schoolCreated: true, inserted: 4, updated: 0 });
    const roster = getRoster(db, 2026, r1.schoolId);
    expect(roster.find((s) => s.name === '齊藤晴祐')?.norm_name).toBe('斉藤晴祐');
    expect(roster.every((s) => s.expected_amount === 12000)).toBe(true);

    // 「草花小学校」表記でも同じ学校として扱う
    const r2 = importRoster(db, parsed, 'C:/x/草花小学校.xlsx', { fiscalYear: 2026 });
    expect(r2).toMatchObject({ schoolId: r1.schoolId, schoolCreated: false, inserted: 0, updated: 4 });

    const r3 = importRoster(db, parsed, 'C:/x/拝島小.xlsx', { fiscalYear: 2026 });
    expect(r3.schoolCode).toBe('S002');
    expect(listSchools(db)).toHaveLength(2);
  });
});

const sample = path.join(__dirname, '..', 'samples', '草花小.xlsx');
describe.skipIf(!fs.existsSync(sample))('サンプル名簿（samples/草花小.xlsx）', () => {
  it('4クラス・全員を取り込める', () => {
    const db = openDatabase(':memory:');
    const r = importRosterFile(db, sample, { fiscalYear: 2026 });
    expect(r.classes.map((c) => c.class_name)).toEqual(['1', '2', '3', 'ふたば学級']);
    expect(r.classes.map((c) => c.count)).toEqual([32, 32, 32, 4]);
    expect(r.inserted).toBe(100);
    expect(r.warnings).toEqual([]);
  });
});
