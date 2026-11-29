import { describe, expect, it } from 'vitest';
import {
  classKey,
  cleanSchoolName,
  extractClassNum,
  formatStandardSchoolName,
  isSameClass,
  isValidAutoSchoolName,
  levenshtein,
  normalizeName,
  normalizeSchoolName,
  parseAmount,
  schoolCompareKey,
} from '../src/shared/normalize';

describe('normalizeName', () => {
  it('空白・全角空白を除去する', () => {
    expect(normalizeName('山田　太郎')).toBe('山田太郎');
    expect(normalizeName(' 山田 太郎 ')).toBe('山田太郎');
  });
  it('敬称・保護者表記を除去する', () => {
    expect(normalizeName('山田太郎様')).toBe('山田太郎');
    expect(normalizeName('山田 太郎 殿')).toBe('山田太郎');
    expect(normalizeName('山田太郎（保護者）')).toBe('山田太郎');
    expect(normalizeName('山田花子の保護者')).toBe('山田花子');
  });
  it('人名異体字を統一する', () => {
    expect(normalizeName('髙橋')).toBe('高橋');
    expect(normalizeName('山﨑')).toBe('山崎');
    expect(normalizeName('渡邊')).toBe('渡辺');
    expect(normalizeName('渡邉')).toBe('渡辺');
    expect(normalizeName('齋藤')).toBe('斉藤');
    expect(normalizeName('齊藤')).toBe('斉藤');
  });
  it('NFKC（半角カナ・全角英字）と記号除去', () => {
    expect(normalizeName('ﾔﾏﾀﾞ ﾀﾛｳ')).toBe('ヤマダタロウ');
    expect(normalizeName('ＴＡＲＯ')).toBe('TARO');
    expect(normalizeName('山田・太郎。')).toBe('山田太郎');
    expect(normalizeName('3-2 山田太郎')).toBe('山田太郎');
  });
  it('々・ー は残す', () => {
    expect(normalizeName('佐々木 ルーシー')).toBe('佐々木ルーシー');
  });
  it('null/空は空文字', () => {
    expect(normalizeName(null)).toBe('');
    expect(normalizeName('')).toBe('');
  });
});

describe('extractClassNum / classKey', () => {
  it.each([
    ['3年2組', '2'],
    ['３年２組', '2'],
    ['3-2', '2'],
    ['3－2', '2'],
    ['二組', '2'],
    ['三年一組', '1'],
    ['2組', '2'],
    ['2', '2'],
    ['B組', 'B'],
    ['3年 4 組', '4'],
  ])('%s → %s', (input, expected) => {
    expect(extractClassNum(input)).toBe(expected);
  });
  it('番号でない場合は null', () => {
    expect(extractClassNum('ひまわり学級')).toBeNull();
    expect(extractClassNum('')).toBeNull();
    expect(extractClassNum(null)).toBeNull();
  });
  it('特別支援学級名は学級を除いて比較', () => {
    expect(classKey('ひまわり学級')).toBe('ひまわり');
    expect(isSameClass('ひまわり', '6年ひまわり学級')).toBe(true);
    expect(isSameClass('2', '6年2組')).toBe(true);
    expect(isSameClass('2', '6年3組')).toBe(false);
    expect(isSameClass('', '')).toBe(false);
  });
});

describe('normalizeSchoolName', () => {
  it('学校種別の揺らぎを吸収する', () => {
    expect(normalizeSchoolName('立川第二中学校')).toBe('立川第二中');
    expect(normalizeSchoolName('拝島小学校')).toBe('拝島小');
    expect(normalizeSchoolName('拝島 小')).toBe('拝島小');
    expect(normalizeSchoolName('都立〇〇高等学校')).toBe('都立〇〇高');
  });
  it('cleanSchoolName / isValidAutoSchoolName / schoolCompareKey', () => {
    expect(cleanSchoolName('[ 武蔵村山三中 ]')).toBe('武蔵村山三中');
    expect(cleanSchoolName('【立川第五中学校】')).toBe('立川第五中学校');
    expect(isValidAutoSchoolName('[ 武蔵村山三中 ]')).toBe(true);
    expect(isValidAutoSchoolName('不明な学校')).toBe(false);
    expect(isValidAutoSchoolName('中学校')).toBe(false);
    expect(isValidAutoSchoolName('')).toBe(false);
    expect(schoolCompareKey('立川第五中学校')).toBe('立川5中');
    expect(schoolCompareKey('立川五中')).toBe('立川5中');
    expect(schoolCompareKey('立川5中')).toBe('立川5中');
    expect(schoolCompareKey('昭島市立昭和中学校')).toBe('昭和中');
    expect(schoolCompareKey('昭和中')).toBe('昭和中');
  });
  it('formatStandardSchoolName の統一表記ルール', () => {
    expect(formatStandardSchoolName('武蔵村山市立第三中学校')).toBe('武蔵村山三中');
    expect(formatStandardSchoolName('立川第五中学校')).toBe('立川五中');
    expect(formatStandardSchoolName('立川市立第5小学校')).toBe('立川五小');
    expect(formatStandardSchoolName('立川5中')).toBe('立川五中');
    expect(formatStandardSchoolName('東京都立第一高等学校')).toBe('東京一高校');
    expect(formatStandardSchoolName('昭島市立昭和中学校')).toBe('昭和中');
    expect(formatStandardSchoolName('羽村市立羽村東小学校')).toBe('羽村東小');
    expect(formatStandardSchoolName('羽村東小学校')).toBe('羽村東小');
    expect(formatStandardSchoolName('東京都立立川高等学校')).toBe('立川高校');
    expect(formatStandardSchoolName('[ 武蔵村山三中 ]')).toBe('武蔵村山三中');
  });
});

describe('parseAmount / levenshtein', () => {
  it('金額', () => {
    expect(parseAmount('¥12,000')).toBe(12000);
    expect(parseAmount('00000012000')).toBe(12000);
    expect(parseAmount('１２０００円')).toBe(12000);
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount('なし')).toBeNull();
    expect(parseAmount(8000)).toBe(8000);
  });
  it('距離', () => {
    expect(levenshtein('山田太郎', '山田太郎')).toBe(0);
    expect(levenshtein('山田太郎', '山田大郎')).toBe(1);
    expect(levenshtein('山田太郎', '山田太')).toBe(1);
    expect(levenshtein('山田太郎', '田中花子')).toBe(4);
  });
});
