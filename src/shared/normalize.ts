/**
 * 氏名・クラス・学校名の正規化ユーティリティ（副作用なし・Electron/画面の両方で利用）
 */

/** 人名の異体字 → 標準字 */
export const NAME_VARIANT_MAP: Record<string, string> = {
  '髙': '高', '﨑': '崎', '嵜': '崎', '邊': '辺', '邉': '辺',
  '齋': '斉', '齊': '斉', '澤': '沢', '濱': '浜', '廣': '広',
  '國': '国', '櫻': '桜', '德': '徳', '眞': '真', '惠': '恵',
  '藏': '蔵', '實': '実', '壽': '寿', '冨': '富', '桒': '桑',
  '曻': '昇', '瀨': '瀬', '槇': '槙', '﨔': '欅', '彅': '薙',
  '圓': '円', '嶋': '島', '嶌': '島', '峯': '峰', '舘': '館',
  '龝': '秋', '乘': '乗', '淸': '清', '靑': '青', '黑': '黒',
  '栁': '柳', '來': '来', '與': '与', '邨': '村', '籠': '篭',
};

/** 末尾の敬称・続柄表記 */
const HONORIFIC_SUFFIX = /(様|殿|さま|さん|御中|保護者|の保護者)+$/u;
/** 括弧付きの補足（例: 山田太郎（保護者）） */
const BRACKET_NOTE = /[（(【\[［][^）)】\]］]*[）)】\]］]/gu;

/**
 * 氏名の正規化
 * NFKC → 括弧注記除去 → 空白除去 → 敬称除去 → 記号・数字除去 → 異体字統一
 */
export function normalizeName(raw: string | null | undefined): string {
  if (!raw) return '';
  let s = String(raw).normalize('NFKC');
  s = s.replace(BRACKET_NOTE, '');
  s = s.replace(/[\s\u200B-\u200D\uFEFF]+/gu, '');
  s = s.replace(HONORIFIC_SUFFIX, '');
  // 文字（漢字・かな・英字・々・ー）以外を除去
  s = s.replace(/[^\p{L}]/gu, '');
  s = Array.from(s).map((ch) => NAME_VARIANT_MAP[ch] ?? ch).join('');
  return s;
}

const KANJI_DIGITS: Record<string, number> = {
  '〇': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9,
};

/** 簡易漢数字 → アラビア数字（〜九十九まで） */
function kanjiNumeralsToDigits(s: string): string {
  return s.replace(/[〇一二三四五六七八九十]+/gu, (m) => {
    if (!m.includes('十')) {
      return Array.from(m).map((c) => String(KANJI_DIGITS[c] ?? c)).join('');
    }
    const [tens, ones] = m.split('十');
    const t = tens === '' ? 1 : KANJI_DIGITS[tens] ?? 1;
    const o = ones === '' || ones === undefined ? 0 : KANJI_DIGITS[ones] ?? 0;
    return String(t * 10 + o);
  });
}

/**
 * クラス文字列からクラス番号（組）を抽出する。
 *  "3年2組" → "2" / "3-2" → "2" / "二組" → "2" / "2" → "2" / "B組" → "B"
 * 番号として解釈できない場合は null。
 */
export function extractClassNum(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = String(raw).normalize('NFKC').replace(/\s+/gu, '');
  if (!s) return null;
  s = kanjiNumeralsToDigits(s);
  let m: RegExpMatchArray | null;
  if ((m = s.match(/(\d+)年(\d+)組/u))) return String(Number(m[2]));
  if ((m = s.match(/(\d+)年([A-Za-z])組/u))) return m[2].toUpperCase();
  if ((m = s.match(/(\d+)[-‐−ー―の](\d+)/u))) return String(Number(m[2]));
  if ((m = s.match(/(\d+)組/u))) return String(Number(m[1]));
  if ((m = s.match(/([A-Za-z])組/u))) return m[1].toUpperCase();
  if ((m = s.match(/^(\d+)$/u))) return String(Number(m[1]));
  if ((m = s.match(/^([A-Za-z])$/u))) return m[1].toUpperCase();
  return null;
}

/**
 * クラス名を比較用キーに変換する。
 * 番号が取れればその番号、取れなければ（特別支援学級名など）学年表記・「学級」「組」を除いた文字列。
 */
export function classKey(raw: string | null | undefined): string {
  const num = extractClassNum(raw);
  if (num !== null) return num;
  if (!raw) return '';
  return String(raw)
    .normalize('NFKC')
    .replace(/\s+/gu, '')
    .replace(/^\d+年/u, '')
    .replace(/(学級|組|クラス)$/u, '');
}

/** 2つのクラス表記が同じクラスを指すか */
export function isSameClass(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = classKey(a);
  const kb = classKey(b);
  return ka !== '' && ka === kb;
}

/**
 * 学校名の正規化（Ver1の normalizeSchool を拡張）
 * 「立川第二中学校」→「立川第二中」、「拝島小学校」→「拝島小」
 */
export function normalizeSchoolName(raw: string | null | undefined): string {
  if (!raw) return '';
  let s = String(raw).normalize('NFKC').replace(/[\s\u200B-\u200D\uFEFF]+/gu, '');
  s = s.replace(/[^\p{L}\p{N}]/gu, '');
  s = s
    .replace(/高等学校$/u, '高')
    .replace(/小学校$/u, '小')
    .replace(/中学校$/u, '中')
    .replace(/高校$/u, '高')
    .replace(/学園$/u, '');
  s = Array.from(s).map((ch) => NAME_VARIANT_MAP[ch] ?? ch).join('');
  return s;
}

/** 振込用紙から抽出した学校名の表示用クリーンアップ（括弧記号・余分な空白の除去） */
export function cleanSchoolName(raw: string | null | undefined): string {
  if (!raw) return '';
  let s = String(raw).normalize('NFKC').trim();
  s = s.replace(/^[\s\[\]【】()（）「」『』]+|[\s\[\]【】()（）「」『』]+$/gu, '');
  s = s.replace(/\s+/gu, ' ').trim();
  return s;
}

/** 自動学校登録の対象として妥当な学校名かどうかを判定する */
export function isValidAutoSchoolName(raw: string | null | undefined): boolean {
  const cleaned = cleanSchoolName(raw);
  const norm = normalizeSchoolName(cleaned);
  if (!norm || Array.from(norm).length < 2) return false;
  if (/不明|読取不可|読み取り不可|該当なし|unknown/iu.test(cleaned)) return false;
  if (/^(小|中|高|学校|小学校|中学校|高校|高等学校|学園)$/u.test(norm)) return false;
  return true;
}

/**
 * 表記ゆれ吸収用の学校名比較キー。
 * 「立川第五中学校」→「立川5中」、「立川五中」→「立川5中」のように漢数字・第を統一する。
 */
export function schoolCompareKey(raw: string | null | undefined): string {
  const norm = normalizeSchoolName(raw);
  if (!norm) return '';
  return kanjiNumeralsToDigits(norm).replace(/第/gu, '');
}

/** 金額文字列 → 数値（カンマ・円記号等を除去）。読めなければ null */
export function parseAmount(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? Math.round(val) : null;
  const numStr = String(val).normalize('NFKC').replace(/[^0-9]/g, '');
  if (numStr === '') return null;
  return Number(numStr);
}

/** レーベンシュタイン距離（コードポイント単位） */
export function levenshtein(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  if (x.length === 0) return y.length;
  if (y.length === 0) return x.length;
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[y.length];
}
