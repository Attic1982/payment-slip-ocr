import {
  DEFAULT_LAYOUT_TEMPLATE,
  type SchoolLayoutTemplate,
  type TemplateRect,
} from '@/shared/template';

function fillBlackRects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  rects: TemplateRect[],
) {
  ctx.fillStyle = '#000000';
  for (const r of rects) {
    ctx.fillRect(width * r.x, height * r.y, width * r.w, height * r.h);
  }
}

function cropRegion(
  canvas: HTMLCanvasElement,
  relX: number,
  relY: number,
  relW: number,
  relH: number,
): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas.toDataURL('image/jpeg', 0.8);

  const width = canvas.width;
  const height = canvas.height;
  const x = width * relX;
  const y = height * relY;
  const w = Math.max(1, width * relW);
  const h = Math.max(1, height * relH);

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = w;
  cropCanvas.height = h;
  const cropCtx = cropCanvas.getContext('2d');
  if (!cropCtx) return canvas.toDataURL('image/jpeg', 0.8);

  cropCtx.drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return cropCanvas.toDataURL('image/jpeg', 0.9);
}

/**
 * 検品リスト用：氏名・通信欄・依頼人名エリアを切り抜く。
 * 個人情報保護のため、住所と電話番号エリアを黒塗りしてからクロップする。
 */
export function cropRedBox(
  canvas: HTMLCanvasElement,
  template?: SchoolLayoutTemplate | null,
): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas.toDataURL('image/jpeg', 0.8);

  const layout = template ?? DEFAULT_LAYOUT_TEMPLATE;
  const width = canvas.width;
  const height = canvas.height;

  // 元キャンバスを壊さずに黒塗り用キャンバスを作る
  const maskedCanvas = document.createElement('canvas');
  maskedCanvas.width = width;
  maskedCanvas.height = height;
  const maskedCtx = maskedCanvas.getContext('2d');
  if (!maskedCtx) return canvas.toDataURL('image/jpeg', 0.8);

  maskedCtx.drawImage(canvas, 0, 0);
  fillBlackRects(maskedCtx, width, height, [layout.redactAddress, layout.redactPhone]);

  const c = layout.cropName;
  return cropRegion(maskedCanvas, c.x, c.y, c.w, c.h);
}

// Amount 1: Grid (Top Center-Right)
export function cropAmount1(
  canvas: HTMLCanvasElement,
  template?: SchoolLayoutTemplate | null,
): string {
  const r = (template ?? DEFAULT_LAYOUT_TEMPLATE).cropAmount1;
  return cropRegion(canvas, r.x, r.y, r.w, r.h);
}

// Amount 2: Right Side Text (Middle Right)
export function cropAmount2(canvas: HTMLCanvasElement): string {
  return cropRegion(canvas, 0.85, 0.21, 0.11, 0.05);
}

// Amount 3: Scanline (Bottom Right)
export function cropAmount3(
  canvas: HTMLCanvasElement,
  template?: SchoolLayoutTemplate | null,
): string {
  const r = (template ?? DEFAULT_LAYOUT_TEMPLATE).cropAmount3;
  return cropRegion(canvas, r.x, r.y, r.w, r.h);
}

/**
 * Ver2.0用：金額欄（Amount1）と右下の機械印字（Amount3）を縦につなげた1枚の画像にする。
 */
export function cropAmountCombined(
  canvas: HTMLCanvasElement,
  template?: SchoolLayoutTemplate | null,
): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas.toDataURL('image/jpeg', 0.8);

  const layout = template ?? DEFAULT_LAYOUT_TEMPLATE;
  const width = canvas.width;
  const height = canvas.height;

  const r1 = {
    x: width * layout.cropAmount1.x,
    y: height * layout.cropAmount1.y,
    w: width * layout.cropAmount1.w,
    h: height * layout.cropAmount1.h,
  };
  const r3 = {
    x: width * layout.cropAmount3.x,
    y: height * layout.cropAmount3.y,
    w: width * layout.cropAmount3.w,
    h: height * layout.cropAmount3.h,
  };

  const gap = 8;
  const outW = Math.ceil(Math.max(r1.w, r3.w));
  const outH = Math.ceil(r1.h + gap + r3.h);

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const outCtx = out.getContext('2d');
  if (!outCtx) return canvas.toDataURL('image/jpeg', 0.8);

  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, outW, outH);

  // 上段: 金額欄（請求額）
  outCtx.drawImage(canvas, r1.x, r1.y, r1.w, r1.h, 0, 0, r1.w, r1.h);

  // 区切り線
  outCtx.fillStyle = '#d1d5db';
  outCtx.fillRect(0, Math.ceil(r1.h) + Math.floor(gap / 2), outW, 1);

  // 下段: 機械印字（実入金額）
  outCtx.drawImage(canvas, r3.x, r3.y, r3.w, r3.h, 0, Math.ceil(r1.h) + gap, r3.w, r3.h);

  return out.toDataURL('image/jpeg', 0.9);
}

/**
 * AI送信用：住所・電話番号・依頼人名欄を黒塗りにしたページ画像を生成する。
 */
export function redactAddressArea(
  canvas: HTMLCanvasElement,
  template?: SchoolLayoutTemplate | null,
): string {
  const layout = template ?? DEFAULT_LAYOUT_TEMPLATE;
  const width = canvas.width;
  const height = canvas.height;

  const redactedCanvas = document.createElement('canvas');
  redactedCanvas.width = width;
  redactedCanvas.height = height;
  const ctx = redactedCanvas.getContext('2d');
  if (!ctx) return canvas.toDataURL('image/jpeg', 0.8);

  ctx.drawImage(canvas, 0, 0);

  const rects: TemplateRect[] = [layout.redactAddress, layout.redactPhone];
  if (layout.redactPayerName) {
    rects.push(layout.redactPayerName);
  }
  fillBlackRects(ctx, width, height, rects);

  return redactedCanvas.toDataURL('image/jpeg', 0.8);
}
