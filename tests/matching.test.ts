import { describe, expect, it } from 'vitest';
import { decideStatus, matchSchool, matchStudent, type RosterStudent } from '../src/shared/matching';
import { normalizeName } from '../src/shared/normalize';

const mk = (id: number, class_name: string, name: string, expected_amount: number | null = 12000): RosterStudent => ({
  id,
  class_name,
  name,
  norm_name: normalizeName(name),
  expected_amount,
});

const roster: RosterStudent[] = [
  mk(1, '1', '山田 太郎'),
  mk(2, '1', '鈴木 花子'),
  mk(3, '2', '佐藤 一郎'),
  mk(4, '3', '佐藤 一郎'), // 同姓同名
  mk(5, '2', '髙橋 健太'),
  mk(6, '2', '田中 美咲'),
  mk(7, 'ひまわり', '小林 翔'),
];

describe('matchStudent - Tier1', () => {
  it('完全一致で1名に確定', () => {
    const r = matchStudent({ ocrName: '山田太郎', ocrClass: '' }, roster);
    expect(r).toMatchObject({ tier: 1, studentId: 1 });
  });
  it('異体字・敬称を吸収して完全一致', () => {
    expect(matchStudent({ ocrName: '高橋 健太 様' }, roster)).toMatchObject({ tier: 1, studentId: 5 });
  });
  it('同姓同名はクラス一致で1名に絞る', () => {
    expect(matchStudent({ ocrName: '佐藤一郎', ocrClass: '6年3組' }, roster)).toMatchObject({ tier: 1, studentId: 4 });
  });
  it('同姓同名でクラス不明なら Tier2', () => {
    const r = matchStudent({ ocrName: '佐藤一郎', ocrClass: '' }, roster);
    expect(r.tier).toBe(2);
    expect(r.candidates.map((c) => c.studentId).sort()).toEqual([3, 4]);
  });
});

describe('matchStudent - Tier2', () => {
  it('別名辞書に一致', () => {
    const r = matchStudent({ ocrName: '山田 一男', ocrClass: '' }, roster, [{ student_id: 1, norm_alias: '山田一男' }]);
    expect(r).toMatchObject({ tier: 2, studentId: 1 });
    expect(r.candidates[0].method).toBe('ALIAS');
  });
  it('3文字以上で1文字誤読を救済', () => {
    const r = matchStudent({ ocrName: '田中美崎' }, roster);
    expect(r).toMatchObject({ tier: 2, studentId: 6 });
    expect(r.candidates[0].method).toBe('FUZZY');
  });
  it('2文字の名前は距離救済しない', () => {
    expect(matchStudent({ ocrName: '小材' }, roster).tier).toBe(3);
  });
  it('クラス一致＋苗字2文字一致（保護者名義）', () => {
    const r = matchStudent({ ocrName: '鈴木 正樹', ocrClass: '1組' }, roster);
    expect(r).toMatchObject({ tier: 2, studentId: 2 });
    expect(r.candidates[0].method).toBe('SURNAME2_CLASS');
  });
  it('クラス一致＋苗字1文字一致（2文字一致が無い場合）', () => {
    const r = matchStudent({ ocrName: '小川 恵', ocrClass: 'ひまわり学級' }, roster);
    expect(r).toMatchObject({ tier: 2, studentId: 7 });
    expect(r.candidates[0].method).toBe('SURNAME1_CLASS');
  });
  it('クラスが違えば苗字救済しない', () => {
    expect(matchStudent({ ocrName: '鈴木 正樹', ocrClass: '2組' }, roster).tier).toBe(3);
  });
});

describe('matchStudent - Tier3', () => {
  it('候補なし', () => {
    expect(matchStudent({ ocrName: '伊藤 誠', ocrClass: '4組' }, roster)).toMatchObject({ tier: 3, studentId: null });
  });
  it('氏名が空', () => {
    expect(matchStudent({ ocrName: '' }, roster)).toMatchObject({ tier: 3, note: '氏名読取不可' });
  });
});

describe('matchSchool', () => {
  const schools = [
    { id: 1, name: '立川第二中学校', short_names: '立川二中,立二中' },
    { id: 2, name: '拝島小学校', short_names: '' },
    { id: 3, name: '拝島第二小学校', short_names: '' },
  ];
  it('正式名・略称で一致', () => {
    expect(matchSchool('立川第二中', schools)).toBe(1);
    expect(matchSchool('立二中', schools)).toBe(1);
    expect(matchSchool('拝島小学校', schools)).toBe(2);
  });
  it('曖昧（複数該当）なら null', () => {
    expect(matchSchool('拝島', schools)).toBeNull();
  });
  it('1文字違いを救済（番号・学校区分が異なる別校は誤結合しない）', () => {
    expect(matchSchool('拝鳥第二小学校', schools)).toBe(3);
    expect(matchSchool('拝島第三小学校', schools)).toBeNull();
    expect(matchSchool('拝島第二中学校', schools)).toBeNull();
  });
  it('該当なし', () => {
    expect(matchSchool('八王子中学校', schools)).toBeNull();
    expect(matchSchool('', schools)).toBeNull();
  });
  it('第・漢数字・アラビア数字・自治体名の表記ゆれを吸収して一致する', () => {
    const list = [
      { id: 10, name: '立川五中', short_names: '' },
      { id: 11, name: '武蔵村山三中', short_names: '' },
      { id: 12, name: '昭和中', short_names: '' },
    ];
    expect(matchSchool('立川第五中学校', list)).toBe(10);
    expect(matchSchool('立川5中', list)).toBe(10);
    expect(matchSchool('武蔵村山市立第三中学校', list)).toBe(11);
    expect(matchSchool('[ 武蔵村山三中 ]', list)).toBe(11);
    expect(matchSchool('昭島市立昭和中学校', list)).toBe(12);
  });
});

describe('decideStatus', () => {
  const tier1 = matchStudent({ ocrName: '山田太郎' }, roster);
  const base = {
    schoolId: 1,
    match: tier1,
    expectedAmount: 12000,
    paidAmount: 12000,
    existingPaymentCount: 0,
    dateValid: true,
  };
  it('全条件を満たせば AUTO_MATCH', () => {
    expect(decideStatus(base)).toEqual({ status: 'AUTO_MATCH', reasons: [] });
  });
  it('差額あり', () => {
    const r = decideStatus({ ...base, paidAmount: 11500 });
    expect(r.status).toBe('NEEDS_REVIEW');
    expect(r.reasons).toContain('差額あり(-500円)');
  });
  it('既入金あり', () => {
    const r = decideStatus({ ...base, existingPaymentCount: 1 });
    expect(r.status).toBe('NEEDS_REVIEW');
    expect(r.reasons[0]).toMatch(/^既入金あり/);
  });
  it('振込日不明', () => {
    const r = decideStatus({ ...base, dateValid: false, dateReason: '振込日不明' });
    expect(r).toEqual({ status: 'NEEDS_REVIEW', reasons: ['振込日不明'] });
  });
  it('学校不明', () => {
    expect(decideStatus({ ...base, schoolId: null, match: null }).reasons).toContain('学校不明');
  });
  it('Tier2 は要確認', () => {
    const t2 = matchStudent({ ocrName: '田中美崎' }, roster);
    const r = decideStatus({ ...base, match: t2 });
    expect(r.status).toBe('NEEDS_REVIEW');
    expect(r.reasons[0]).toMatch(/^候補あり/);
  });
  it('金額読取不可', () => {
    expect(decideStatus({ ...base, paidAmount: null }).reasons).toContain('金額読取不可');
  });
});
