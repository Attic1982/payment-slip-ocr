/**
 * 振込日の解釈（和暦・西暦・年なし → 'YYYY-MM-DD'）と妥当性判定
 */

export interface ParsedDate {
  /** 'YYYY-MM-DD'。解釈できなければ null */
  date: string | null;
  valid: boolean;
  /** valid=false の理由 */
  reason?: string;
}

const ERA_BASE: Record<string, number> = {
  R: 2018, '令和': 2018, '令': 2018,
  H: 1988, '平成': 1988, '平': 1988,
};

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** 年度（4月始まり）から、年が省略された月日の年を推定 */
function inferYear(month: number, fiscalYear: number): number {
  return month >= 4 ? fiscalYear : fiscalYear + 1;
}

/** 2桁以下の年を西暦に変換（1〜19: 令和とみなす / 20〜99: 20xx） */
function expandShortYear(y: number): number {
  if (y < 20) return 2018 + y;
  if (y < 100) return 2000 + y;
  return y;
}

/**
 * 文字列から年月日を取り出す。年なしの場合は年度から推定。
 */
export function parseDateLoose(raw: string | null | undefined, fiscalYear: number): string | null {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).normalize('NFKC').replace(/\s+/gu, '');
  if (!s) return null;
  s = s.replace(/元年/u, '1年');

  let y: number | null = null;
  let m: number | null = null;
  let d: number | null = null;
  let mt: RegExpMatchArray | null;

  if ((mt = s.match(/(令和|平成|令|平|R|H)\.?(\d{1,2})[.\/\-年](\d{1,2})[.\/\-月](\d{1,2})日?/iu))) {
    const era = mt[1].toUpperCase();
    y = (ERA_BASE[era] ?? ERA_BASE[mt[1]]) + Number(mt[2]);
    m = Number(mt[3]);
    d = Number(mt[4]);
  } else if ((mt = s.match(/(\d{4})[.\/\-年](\d{1,2})[.\/\-月](\d{1,2})日?/u))) {
    y = Number(mt[1]);
    m = Number(mt[2]);
    d = Number(mt[3]);
  } else if ((mt = s.match(/^(\d{8})$/u))) {
    y = Number(mt[1].slice(0, 4));
    m = Number(mt[1].slice(4, 6));
    d = Number(mt[1].slice(6, 8));
  } else if ((mt = s.match(/(\d{1,2})[.\/\-年](\d{1,2})[.\/\-月](\d{1,2})日?/u))) {
    y = expandShortYear(Number(mt[1]));
    m = Number(mt[2]);
    d = Number(mt[3]);
  } else if ((mt = s.match(/(\d{1,2})[.\/\-月](\d{1,2})日?/u))) {
    m = Number(mt[1]);
    d = Number(mt[2]);
    y = inferYear(m, fiscalYear);
  }

  if (y === null || m === null || d === null) return null;
  if (!isValidYmd(y, m, d)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** 'YYYY-MM-DD' の今日（ローカル時刻） */
export function todayYmd(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * 振込日を解釈し、妥当性（年度内・未来日でない）を判定する。
 * 妥当範囲: (年度-1)年1月1日 〜 min(年度+1年3月31日, 今日)
 *   ※前年度の1〜3月に早めに振り込むケースを許容
 */
export function parsePaymentDate(
  raw: string | null | undefined,
  fiscalYear: number,
  today: string = todayYmd(),
): ParsedDate {
  const date = parseDateLoose(raw, fiscalYear);
  if (!date) return { date: null, valid: false, reason: '振込日不明' };
  const min = `${fiscalYear - 1}-01-01`;
  const max = `${fiscalYear + 1}-03-31`;
  if (date > today) return { date, valid: false, reason: '振込日が未来' };
  if (date < min || date > max) return { date, valid: false, reason: '振込日が年度外' };
  return { date, valid: true };
}

/** 日付から学校年度（4月始まり）を求める */
export function fiscalYearOf(ymd: string): number {
  const [y, m] = ymd.split('-').map(Number);
  return m >= 4 ? y : y - 1;
}
