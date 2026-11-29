/**
 * 学校別の振込用紙レイアウトテンプレート定義（座標は 0.0〜1.0 の相対値）
 * テンプレート未登録の学校は DEFAULT_LAYOUT_TEMPLATE がそのまま使われる。
 */

export interface TemplateRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SchoolLayoutTemplate {
  /** 検品リスト用：氏名・通信欄・依頼人名を含むクロップ範囲 */
  cropName: TemplateRect;
  /** 請求額（中央上部の金額欄）クロップ範囲 */
  cropAmount1: TemplateRect;
  /** 実入金額（右下の機械印字）クロップ範囲 */
  cropAmount3: TemplateRect;
  /** 黒塗り対象：郵便番号・住所欄 */
  redactAddress: TemplateRect;
  /** 黒塗り対象：ご連絡先電話番号欄 */
  redactPhone: TemplateRect;
  /** AI送信用のみ追加黒塗り：依頼人名（保護者名）欄 */
  redactPayerName?: TemplateRect;
  /** AI向け位置ヒント：学校名 */
  fieldSchool?: TemplateRect;
  /** AI向け位置ヒント：クラス */
  fieldClass?: TemplateRect;
  /** AI向け位置ヒント：生徒氏名 */
  fieldStudentName?: TemplateRect;
  /** AI向け位置ヒント：取扱年月日（振込日） */
  fieldPaymentDate?: TemplateRect;
}

export interface SchoolTemplateRecord {
  id: number;
  school_id: number;
  sample_image_path: string | null;
  layout: SchoolLayoutTemplate;
  ocr_hint: string | null;
  updated_at: string;
}

/** 添付ダミー振込用紙の実測値に基づく標準レイアウト */
export const DEFAULT_LAYOUT_TEMPLATE: SchoolLayoutTemplate = {
  cropName: { x: 0.050, y: 0.296, w: 0.622, h: 0.488 },
  cropAmount1: { x: 0.530, y: 0.120, w: 0.180, h: 0.080 },
  cropAmount3: { x: 0.850, y: 0.670, w: 0.110, h: 0.060 },
  redactAddress: { x: 0.060, y: 0.495, w: 0.495, h: 0.118 },
  redactPhone: { x: 0.055, y: 0.740, w: 0.415, h: 0.048 },
  redactPayerName: { x: 0.060, y: 0.625, w: 0.405, h: 0.105 },
  fieldSchool: { x: 0.220, y: 0.295, w: 0.260, h: 0.055 },
  fieldClass: { x: 0.065, y: 0.415, w: 0.100, h: 0.065 },
  fieldStudentName: { x: 0.210, y: 0.415, w: 0.260, h: 0.065 },
  fieldPaymentDate: { x: 0.710, y: 0.310, w: 0.260, h: 0.070 },
};

export function clampRect(rect: Partial<TemplateRect> | null | undefined, fallback: TemplateRect): TemplateRect {
  if (!rect) return { ...fallback };
  const clamp01 = (v: unknown, def: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : def;
  const x = clamp01(rect.x, fallback.x);
  const y = clamp01(rect.y, fallback.y);
  const w = Math.min(1 - x, Math.max(0.01, clamp01(rect.w, fallback.w)));
  const h = Math.min(1 - y, Math.max(0.01, clamp01(rect.h, fallback.h)));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    w: Number(w.toFixed(4)),
    h: Number(h.toFixed(4)),
  };
}

/** 欠損フィールドを標準値で補完した完全なテンプレートを返す */
export function mergeWithDefaultTemplate(partial?: Partial<SchoolLayoutTemplate> | null): SchoolLayoutTemplate {
  const d = DEFAULT_LAYOUT_TEMPLATE;
  return {
    cropName: clampRect(partial?.cropName, d.cropName),
    cropAmount1: clampRect(partial?.cropAmount1, d.cropAmount1),
    cropAmount3: clampRect(partial?.cropAmount3, d.cropAmount3),
    redactAddress: clampRect(partial?.redactAddress, d.redactAddress),
    redactPhone: clampRect(partial?.redactPhone, d.redactPhone),
    redactPayerName: partial?.redactPayerName ? clampRect(partial.redactPayerName, d.redactPayerName!) : { ...d.redactPayerName! },
    fieldSchool: partial?.fieldSchool ? clampRect(partial.fieldSchool, d.fieldSchool!) : { ...d.fieldSchool! },
    fieldClass: partial?.fieldClass ? clampRect(partial.fieldClass, d.fieldClass!) : { ...d.fieldClass! },
    fieldStudentName: partial?.fieldStudentName ? clampRect(partial.fieldStudentName, d.fieldStudentName!) : { ...d.fieldStudentName! },
    fieldPaymentDate: partial?.fieldPaymentDate ? clampRect(partial.fieldPaymentDate, d.fieldPaymentDate!) : { ...d.fieldPaymentDate! },
  };
}

function fmtRectPct(r: TemplateRect): string {
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  return `左${pct(r.x)}〜${pct(r.x + r.w)}, 上${pct(r.y)}〜${pct(r.y + r.h)}`;
}

/** テンプレート座標から Vertex AI に渡す位置ガイド文字列を生成する */
export function buildLayoutOcrHint(layout: SchoolLayoutTemplate, customHint?: string | null): string {
  const lines: string[] = [];
  if (layout.fieldSchool) lines.push(`- 学校名(schoolName): 画像の ${fmtRectPct(layout.fieldSchool)} 付近`);
  if (layout.fieldClass) lines.push(`- クラス(className): 画像の ${fmtRectPct(layout.fieldClass)} 付近`);
  if (layout.fieldStudentName) lines.push(`- 生徒氏名(name): 画像の ${fmtRectPct(layout.fieldStudentName)} 付近`);
  lines.push(`- 請求額(transferAmount): 画像の ${fmtRectPct(layout.cropAmount1)} 付近`);
  lines.push(`- 実入金額(actualPaidAmount): 画像の ${fmtRectPct(layout.cropAmount3)} 付近`);
  if (layout.fieldPaymentDate) lines.push(`- 取扱年月日(paymentDate): 画像の ${fmtRectPct(layout.fieldPaymentDate)} 付近`);
  if (customHint && customHint.trim()) {
    lines.push(`- 補足メモ: ${customHint.trim()}`);
  }
  return lines.join('\n');
}
