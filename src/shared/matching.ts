/**
 * 氏名照合（3段階マッチング）とステータス判定
 */
import { isSameClass, levenshtein, normalizeName, normalizeSchoolName, schoolCompareKey } from './normalize';
import type { PaymentStatus } from './types';

export interface RosterStudent {
  id: number;
  class_name: string;
  name: string;
  norm_name: string;
  expected_amount: number | null;
}

export interface AliasEntry {
  student_id: number;
  norm_alias: string;
}

export type MatchMethod =
  | 'EXACT'
  | 'EXACT_CLASS'
  | 'ALIAS'
  | 'FUZZY'
  | 'SURNAME2_CLASS'
  | 'SURNAME1_CLASS';

export interface MatchCandidate {
  studentId: number;
  method: MatchMethod;
  score: number;
}

export interface MatchResult {
  tier: 1 | 2 | 3;
  /** Tier1: 確定した生徒 / Tier2: 最有力候補 / Tier3: null */
  studentId: number | null;
  candidates: MatchCandidate[];
  /** 判定の説明（review_reason 用） */
  note: string;
}

const METHOD_SCORE: Record<MatchMethod, number> = {
  EXACT: 100,
  EXACT_CLASS: 100,
  ALIAS: 90,
  FUZZY: 80,
  SURNAME2_CLASS: 70,
  SURNAME1_CLASS: 50,
};

export const METHOD_LABEL: Record<MatchMethod, string> = {
  EXACT: '完全一致',
  EXACT_CLASS: '完全一致(クラス)',
  ALIAS: '別名辞書',
  FUZZY: '1文字違い',
  SURNAME2_CLASS: 'クラス+苗字2文字',
  SURNAME1_CLASS: 'クラス+苗字1文字',
};

/**
 * 対象学校の名簿に対して3段階マッチングを行う。
 */
export function matchStudent(
  input: { ocrName: string | null | undefined; ocrClass?: string | null },
  roster: RosterStudent[],
  aliases: AliasEntry[] = [],
): MatchResult {
  const norm = normalizeName(input.ocrName);
  const ocrClass = input.ocrClass ?? '';
  if (!norm) {
    return { tier: 3, studentId: null, candidates: [], note: '氏名読取不可' };
  }

  // ---- Tier 1: 完全一致 ----
  const exact = roster.filter((s) => s.norm_name === norm);
  if (exact.length === 1) {
    return {
      tier: 1,
      studentId: exact[0].id,
      candidates: [{ studentId: exact[0].id, method: 'EXACT', score: 100 }],
      note: '完全一致',
    };
  }
  if (exact.length > 1) {
    const sameClass = exact.filter((s) => isSameClass(s.class_name, ocrClass));
    if (sameClass.length === 1) {
      return {
        tier: 1,
        studentId: sameClass[0].id,
        candidates: [{ studentId: sameClass[0].id, method: 'EXACT_CLASS', score: 100 }],
        note: '完全一致(同姓同名をクラスで特定)',
      };
    }
    const candidates = exact.map((s) => ({ studentId: s.id, method: 'EXACT' as const, score: 95 }));
    return {
      tier: 2,
      studentId: sameClass.length > 0 ? sameClass[0].id : null,
      candidates,
      note: '同姓同名あり(クラスで特定不可)',
    };
  }

  // ---- Tier 2: 候補付き要確認 ----
  const found = new Map<number, MatchCandidate>();
  const add = (studentId: number, method: MatchMethod) => {
    const score = METHOD_SCORE[method];
    const cur = found.get(studentId);
    if (!cur || cur.score < score) found.set(studentId, { studentId, method, score });
  };
  const rosterIds = new Set(roster.map((s) => s.id));

  // (a) 別名辞書
  for (const a of aliases) {
    if (a.norm_alias === norm && rosterIds.has(a.student_id)) add(a.student_id, 'ALIAS');
  }

  // (b) 3文字以上 かつ 距離1以内（1文字誤読）
  if (Array.from(norm).length >= 3) {
    for (const s of roster) {
      if (Math.abs(Array.from(s.norm_name).length - Array.from(norm).length) > 1) continue;
      if (levenshtein(s.norm_name, norm) <= 1) add(s.id, 'FUZZY');
    }
  }

  // (c) クラス一致 + 苗字（先頭2文字 → 無ければ1文字）一致：保護者名義救済
  if (ocrClass) {
    const sameClass = roster.filter((s) => isSameClass(s.class_name, ocrClass));
    const head2 = Array.from(norm).slice(0, 2).join('');
    const head1 = Array.from(norm)[0];
    const by2 = head2.length === 2 ? sameClass.filter((s) => s.norm_name.startsWith(head2)) : [];
    if (by2.length > 0) {
      by2.forEach((s) => add(s.id, 'SURNAME2_CLASS'));
    } else {
      sameClass.filter((s) => s.norm_name.startsWith(head1)).forEach((s) => add(s.id, 'SURNAME1_CLASS'));
    }
  }

  if (found.size > 0) {
    const classOf = new Map(roster.map((s) => [s.id, s.class_name]));
    const candidates = [...found.values()]
      .map((c) => ({
        ...c,
        // クラス一致は同点時の優先度を上げる
        score: c.score + (ocrClass && isSameClass(classOf.get(c.studentId), ocrClass) ? 5 : 0),
      }))
      .sort((a, b) => b.score - a.score || a.studentId - b.studentId);
    return {
      tier: 2,
      studentId: candidates[0].studentId,
      candidates,
      note: `候補あり(${METHOD_LABEL[candidates[0].method]}${candidates.length > 1 ? ` 他${candidates.length - 1}件` : ''})`,
    };
  }

  // ---- Tier 3: 特定不可 ----
  return { tier: 3, studentId: null, candidates: [], note: '名簿不一致' };
}

// ------------------------------------------------------------------
// 学校の特定
// ------------------------------------------------------------------

export interface SchoolEntry {
  id: number;
  name: string;
  short_names: string;
}

/** OCRの学校名から学校を特定（完全一致 → 比較キー一致 → 包含一致 → 1文字違い の順、一意な場合のみ） */
export function matchSchool(ocrSchoolName: string | null | undefined, schools: SchoolEntry[]): number | null {
  const q = normalizeSchoolName(ocrSchoolName);
  if (!q) return null;
  const keysOf = (s: SchoolEntry) =>
    [s.name, ...s.short_names.split(/[,、，]/u)].map((k) => normalizeSchoolName(k)).filter((k) => k.length > 0);

  const exact = schools.filter((s) => keysOf(s).includes(q));
  if (exact.length === 1) return exact[0].id;
  if (exact.length > 1) return null;

  const qCmp = schoolCompareKey(ocrSchoolName);
  if (qCmp) {
    const cmpMatches = schools.filter((s) =>
      [s.name, ...s.short_names.split(/[,、，]/u)]
        .map((k) => schoolCompareKey(k))
        .filter((k) => k.length > 0)
        .includes(qCmp),
    );
    if (cmpMatches.length === 1) return cmpMatches[0].id;
    if (cmpMatches.length > 1) return null;
  }

  const contains = schools.filter((s) => keysOf(s).some((k) => k.length >= 2 && (q.includes(k) || k.includes(q))));
  if (contains.length === 1) return contains[0].id;
  if (contains.length > 1) return null;

  if (Array.from(q).length >= 4) {
    const schoolDigits = (raw: string) => (schoolCompareKey(raw).match(/\d+/gu) ?? []).join(',');
    const schoolSuffix = (norm: string) => (/[小中高]$/u.exec(norm)?.[0] ?? '');
    const qDigits = schoolDigits(ocrSchoolName ?? '');
    const qSuffix = schoolSuffix(q);
    const fuzzy = schools.filter((s) =>
      [s.name, ...s.short_names.split(/[,、，]/u)].some((rawKey) => {
        const k = normalizeSchoolName(rawKey);
        if (!k || levenshtein(k, q) > 1) return false;
        if (schoolDigits(rawKey) !== qDigits) return false;
        const kSuffix = schoolSuffix(k);
        if (qSuffix && kSuffix && qSuffix !== kSuffix) return false;
        return true;
      }),
    );
    if (fuzzy.length === 1) return fuzzy[0].id;
  }
  return null;
}

// ------------------------------------------------------------------
// ステータス判定
// ------------------------------------------------------------------

export interface StatusInput {
  schoolId: number | null;
  match: MatchResult | null;
  /** 照合した生徒の振込予定額（生徒→学校既定の順で解決済み） */
  expectedAmount: number | null;
  paidAmount: number | null;
  /** 該当生徒の既存入金件数（IGNORED以外） */
  existingPaymentCount: number;
  dateValid: boolean;
  dateReason?: string;
}

export interface StatusDecision {
  status: Extract<PaymentStatus, 'AUTO_MATCH' | 'NEEDS_REVIEW'>;
  reasons: string[];
}

export function decideStatus(input: StatusInput): StatusDecision {
  const reasons: string[] = [];
  if (input.schoolId === null) {
    reasons.push('学校不明');
  } else if (!input.match || input.match.tier === 3) {
    reasons.push(input.match?.note ?? '名簿不一致');
  } else if (input.match.tier === 2) {
    reasons.push(input.match.note);
  }

  if (input.paidAmount === null) {
    reasons.push('金額読取不可');
  } else if (input.match && input.match.tier === 1) {
    if (input.expectedAmount === null) {
      reasons.push('振込予定額未設定');
    } else if (input.paidAmount !== input.expectedAmount) {
      const diff = input.paidAmount - input.expectedAmount;
      reasons.push(`差額あり(${diff > 0 ? '+' : ''}${diff.toLocaleString('ja-JP')}円)`);
    }
  }

  if (input.match && input.match.studentId !== null && input.existingPaymentCount > 0) {
    reasons.push(`既入金あり(${input.existingPaymentCount}件・重複/追加振込の可能性)`);
  }

  if (!input.dateValid) reasons.push(input.dateReason ?? '振込日不明');

  const isAuto = reasons.length === 0 && input.match?.tier === 1;
  return { status: isAuto ? 'AUTO_MATCH' : 'NEEDS_REVIEW', reasons };
}
