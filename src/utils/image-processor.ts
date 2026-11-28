export function cropRedBox(canvas: HTMLCanvasElement): string {
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas.toDataURL('image/jpeg', 0.8);

    const width = canvas.width;
    const height = canvas.height;

    // Updated coordinates based on ver0.1.3b requirement image
    // Relative: x=4.98%, y=29.64%, w=62.21%, h=45.74%
    const x = width * 0.050;
    const y = height * 0.296;
    const w = width * 0.622;
    const h = height * 0.458;

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = w;
    cropCanvas.height = h;
    const cropCtx = cropCanvas.getContext('2d');

    if (!cropCtx) return canvas.toDataURL('image/jpeg', 0.8);

    cropCtx.drawImage(canvas, x, y, w, h, 0, 0, w, h);

    return cropCanvas.toDataURL('image/jpeg', 0.9);
}

// Helper to crop a specific relative region
function cropRegion(canvas: HTMLCanvasElement, relX: number, relY: number, relW: number, relH: number): string {
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas.toDataURL('image/jpeg', 0.8);

    const width = canvas.width;
    const height = canvas.height;

    const x = width * relX;
    const y = height * relY;
    const w = width * relW;
    const h = height * relH;

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = w;
    cropCanvas.height = h;
    const cropCtx = cropCanvas.getContext('2d');

    if (!cropCtx) return canvas.toDataURL('image/jpeg', 0.8);

    cropCtx.drawImage(canvas, x, y, w, h, 0, 0, w, h);

    return cropCanvas.toDataURL('image/jpeg', 0.9);
}

// Amount 1: Grid (Top Center-Right)
// x=53.22%, y=12.61%, w=14.55%, h=7.90%
export function cropAmount1(canvas: HTMLCanvasElement): string {
    return cropRegion(canvas, 0.53, 0.12, 0.18, 0.08); // Increased width from 0.15 to 0.18
}

// Amount 2: Right Side Text (Middle Right)
// x=85.94%, y=21.58%, w=8.11%, h=4.41%
export function cropAmount2(canvas: HTMLCanvasElement): string {
    return cropRegion(canvas, 0.85, 0.21, 0.11, 0.05); // Increased width from 0.09 to 0.11
}

// Amount 3: Scanline (Bottom Right)
// x=85.74%, y=67.33%, w=8.69%, h=5.32%
export function cropAmount3(canvas: HTMLCanvasElement): string {
    return cropRegion(canvas, 0.85, 0.67, 0.11, 0.06); // Increased width from 0.09 to 0.11
}

/**
 * Ver2.0用：金額欄（Amount1）と右下の機械印字（Amount3）を縦につなげた1枚の画像にする。
 */
export function cropAmountCombined(canvas: HTMLCanvasElement): string {
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas.toDataURL('image/jpeg', 0.8);

    const width = canvas.width;
    const height = canvas.height;

    const r1 = { x: width * 0.53, y: height * 0.12, w: width * 0.18, h: height * 0.08 };
    const r3 = { x: width * 0.85, y: height * 0.67, w: width * 0.11, h: height * 0.06 };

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
 * AI送信用：住所欄を黒塗りにしたページ画像を生成する。
 * 黒塗り対象: 郵便番号・住所・依頼人名（用紙左下の個人情報エリア）
 *
 * 元のcanvasは変更せず、コピーした新しいcanvasで黒塗りを行い、
 * そのDataURLを返す。
 */
export function redactAddressArea(canvas: HTMLCanvasElement): string {
    const width = canvas.width;
    const height = canvas.height;

    // 元の画像をコピー（元のcanvasを壊さない）
    const redactedCanvas = document.createElement('canvas');
    redactedCanvas.width = width;
    redactedCanvas.height = height;
    const ctx = redactedCanvas.getContext('2d');
    if (!ctx) return canvas.toDataURL('image/jpeg', 0.8);

    ctx.drawImage(canvas, 0, 0);

    // --- 黒塗りエリア定義 ---
    // 振込用紙の住所欄（郵便番号〜依頼人名）の相対座標
    // 左下エリア: 郵便番号行 + 住所行 + 氏名行
    const redactRegions = [
        // 郵便番号欄（〒xxx-xxxx）
        { x: 0.045, y: 0.505, w: 0.35, h: 0.055 },
        // 住所欄
        { x: 0.045, y: 0.555, w: 0.55, h: 0.085 },
        // 依頼人名欄
        { x: 0.045, y: 0.635, w: 0.35, h: 0.075 },
    ];

    ctx.fillStyle = '#000000';
    for (const region of redactRegions) {
        const rx = width * region.x;
        const ry = height * region.y;
        const rw = width * region.w;
        const rh = height * region.h;
        ctx.fillRect(rx, ry, rw, rh);
    }

    return redactedCanvas.toDataURL('image/jpeg', 0.8);
}
