import { describe, expect, it } from 'vitest';
import { fiscalYearOf, parseDateLoose, parsePaymentDate } from '../src/shared/dateParse';

describe('parseDateLoose', () => {
  it.each([
    ['2026-11-28', '2026-11-28'],
    ['2026/11/28', '2026-11-28'],
    ['2026年11月28日', '2026-11-28'],
    ['R8.11.28', '2026-11-28'],
    ['R 8.11.28', '2026-11-28'],
    ['令和8年11月28日', '2026-11-28'],
    ['令和元年5月1日', '2019-05-01'],
    ['8.11.28', '2026-11-28'],
    ['26.11.28', '2026-11-28'],
    ['20261128', '2026-11-28'],
    ['１１月２８日', '2026-11-28'],
    ['11/28', '2026-11-28'],
    ['2/3', '2027-02-03'], // 年度2026の2月 → 2027年
  ])('%s → %s', (input, expected) => {
    expect(parseDateLoose(input, 2026)).toBe(expected);
  });
  it('解釈不能・存在しない日付は null', () => {
    expect(parseDateLoose('', 2026)).toBeNull();
    expect(parseDateLoose('不明', 2026)).toBeNull();
    expect(parseDateLoose('2026/02/30', 2026)).toBeNull();
    expect(parseDateLoose(null, 2026)).toBeNull();
  });
});

describe('parsePaymentDate', () => {
  const today = '2026-11-28';
  it('年度内かつ今日以前なら妥当', () => {
    expect(parsePaymentDate('2026/11/28', 2026, today)).toEqual({ date: '2026-11-28', valid: true });
  });
  it('未来日は不正', () => {
    expect(parsePaymentDate('2026/12/01', 2026, today)).toMatchObject({ valid: false, reason: '振込日が未来' });
  });
  it('年度外は不正', () => {
    expect(parsePaymentDate('2024/06/01', 2026, today)).toMatchObject({ valid: false, reason: '振込日が年度外' });
  });
  it('読めない場合', () => {
    expect(parsePaymentDate(null, 2026, today)).toEqual({ date: null, valid: false, reason: '振込日不明' });
  });
  it('fiscalYearOf', () => {
    expect(fiscalYearOf('2026-04-01')).toBe(2026);
    expect(fiscalYearOf('2027-03-31')).toBe(2026);
  });
});
