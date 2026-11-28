'use client';

/**
 * pdfjs-dist を使ったPDFレンダリング・Ver2.0取込パイプライン（レンダラー側）
 */
import { cropAmountCombined, cropRedBox, redactAddressArea } from './image-processor';
import type { IngestPageResult, OcrPageItem } from '@/shared/types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjsPromise: Promise<any> | null = null;

export async function getPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

export async function loadPdfDocument(bytes: Uint8Array) {
  const pdfjs = await getPdfJs();
  // pdfjs は内部で ArrayBuffer を転送（detach）することがあるためコピーを渡す
  const copy = new Uint8Array(bytes);
  return pdfjs.getDocument({
    data: copy,
    cMapUrl: '/cmaps/',
    cMapPacked: true,
  }).promise;
}

/** PDFの1ページを指定倍率でCanvasへ描画する */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function renderPdfPageToCanvas(pdfDoc: any, pageNo: number, scale: number): Promise<HTMLCanvasElement> {
  const page = await pdfDoc.getPage(pageNo);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context の取得に失敗しました');
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas;
}

export interface IngestProgress {
  fileName: string;
  currentPage: number;
  totalPages: number;
  autoMatched: number;
  needsReview: number;
  errors: string[];
}

/**
 * 1つのPDFファイルを保存 → 全ページOCR解析 → クロップ画像生成 → 名寄せ＆DB登録まで一括実行する
 */
export async function processPdfFileForIngest(
  fileName: string,
  bytes: Uint8Array,
  fiscalYear: number,
  onProgress?: (progress: IngestProgress) => void,
): Promise<{
  pdfPath: string;
  totalPages: number;
  results: IngestPageResult[];
  errors: string[];
}> {
  if (!window.electron) {
    throw new Error('Electron 環境でのみ利用できます');
  }

  // 1. 元PDFを data/pdfs/{年度}/{YYYYMMDD}/ に保存
  const { pdfPath } = await window.electron.savePdf({ fileName, bytes, fiscalYear });

  // 2. pdfjs でページ数取得
  const pdfDoc = await loadPdfDocument(bytes);
  const totalPages: number = pdfDoc.numPages;

  const results: IngestPageResult[] = [];
  const errors: string[] = [];
  let autoMatched = 0;
  let needsReview = 0;

  for (let pageNo = 1; pageNo <= totalPages; pageNo++) {
    onProgress?.({ fileName, currentPage: pageNo, totalPages, autoMatched, needsReview, errors: [...errors] });
    try {
      const canvas = await renderPdfPageToCanvas(pdfDoc, pageNo, 3.0);
      const redactedDataUrl = redactAddressArea(canvas);
      const cropNameDataUrl = cropRedBox(canvas);
      const cropAmountDataUrl = cropAmountCombined(canvas);

      const ocrRaw = await window.electron.analyzeImage(redactedDataUrl);
      if (!Array.isArray(ocrRaw)) {
        const msg = ocrRaw?.error || 'OCR解析に失敗しました';
        errors.push(`p.${pageNo}: ${msg}`);
        // エラー時も空データとして要確認に登録しておき、元PDFから手動確認できるようにする
        const fallbackItem: OcrPageItem = {
          schoolName: '',
          className: '',
          name: '',
          transferAmount: null,
          actualPaidAmount: null,
          paymentDate: null,
        };
        const res = await window.electron.ingestPage({
          fiscalYear,
          ocr: fallbackItem,
          pdfPath,
          pdfPageNo: pageNo,
          cropNameDataUrl,
          cropAmountDataUrl,
        });
        results.push(res);
        needsReview += 1;
        continue;
      }

      const items: OcrPageItem[] =
        ocrRaw.length > 0
          ? ocrRaw
          : [
              {
                schoolName: '',
                className: '',
                name: '',
                transferAmount: null,
                actualPaidAmount: null,
                paymentDate: null,
              },
            ];

      for (const item of items) {
        const res = await window.electron.ingestPage({
          fiscalYear,
          ocr: item,
          pdfPath,
          pdfPageNo: pageNo,
          cropNameDataUrl,
          cropAmountDataUrl,
        });
        results.push(res);
        if (res.payment.status === 'AUTO_MATCH') autoMatched += 1;
        else needsReview += 1;
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(`p.${pageNo}: ${msg}`);
    }
  }

  onProgress?.({ fileName, currentPage: totalPages, totalPages, autoMatched, needsReview, errors: [...errors] });
  try {
    await pdfDoc.destroy();
  } catch {
    // ignore
  }
  return { pdfPath, totalPages, results, errors };
}

/** data/ 相対パスを app-data:// URL に変換 */
export function appDataUrl(relPath: string | null | undefined): string | null {
  if (!relPath) return null;
  const encoded = relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `app-data://local/${encoded}`;
}
