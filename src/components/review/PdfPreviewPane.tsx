'use client';

import { useEffect, useRef, useState } from 'react';
import { RotateCw, ZoomIn, ZoomOut, Maximize2, FileText } from 'lucide-react';
import { loadPdfDocument } from '@/utils/pdf-renderer';

interface PdfPreviewPaneProps {
  pdfPath: string | null;
  pageNo: number | null;
}

// 同一PDFをページ移動時に再読込しないための簡易キャッシュ
const pdfBytesCache = new Map<string, Uint8Array>();

export function PdfPreviewPane({ pdfPath, pageNo }: PdfPreviewPaneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoom, setZoom] = useState(1.0);
  const [rotation, setRotation] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let activeDoc: any = null;

    async function render() {
      if (!pdfPath || !pageNo || !window.electron) {
        setError(null);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        let bytes = pdfBytesCache.get(pdfPath);
        if (!bytes) {
          const loaded = await window.electron.readPdfBytes(pdfPath);
          if (!loaded) {
            if (!cancelled) setError('元PDFファイルが見つかりません');
            return;
          }
          bytes = new Uint8Array(loaded);
          // キャッシュは最大10ファイルまで
          if (pdfBytesCache.size >= 10) {
            const firstKey = pdfBytesCache.keys().next().value;
            if (firstKey) pdfBytesCache.delete(firstKey);
          }
          pdfBytesCache.set(pdfPath, bytes);
        }

        if (cancelled) return;
        activeDoc = await loadPdfDocument(bytes);
        if (cancelled) return;

        const safePage = Math.min(Math.max(1, pageNo), activeDoc.numPages);
        const page = await activeDoc.getPage(safePage);
        if (cancelled) return;

        const viewport = page.getViewport({ scale: 1.5 * zoom, rotation });
        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        await page.render({ canvasContext: ctx, viewport }).promise;
      } catch (e: unknown) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'PDFの表示に失敗しました');
        }
      } finally {
        if (!cancelled) setLoading(false);
        if (activeDoc) {
          try {
            await activeDoc.destroy();
          } catch {
            // ignore
          }
        }
      }
    }

    render();
    return () => {
      cancelled = true;
    };
  }, [pdfPath, pageNo, zoom, rotation]);

  return (
    <div className="flex flex-col h-full bg-slate-900 rounded-lg overflow-hidden border border-slate-700">
      <div className="flex items-center justify-between px-3 py-1.5 bg-slate-800 text-slate-200 text-xs shrink-0">
        <div className="flex items-center gap-1.5 truncate">
          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate">
            {pdfPath ? `${pdfPath.split('/').pop()} (p.${pageNo ?? 1})` : '元PDFなし'}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="p-1 rounded hover:bg-slate-700"
            title="縮小"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3.0, Number((z + 0.25).toFixed(2))))}
            className="p-1 rounded hover:bg-slate-700"
            title="拡大"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            className="p-1 rounded hover:bg-slate-700"
            title="90度回転"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1.0);
              setRotation(0);
            }}
            className="p-1 rounded hover:bg-slate-700"
            title="リセット"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto flex items-center justify-center p-2 relative">
        {!pdfPath ? (
          <div className="text-slate-500 text-xs">伝票を選択すると元PDFを表示します</div>
        ) : error ? (
          <div className="text-rose-400 text-xs px-3 text-center">{error}</div>
        ) : (
          <>
            {loading && (
              <div className="absolute inset-0 bg-slate-900/60 flex items-center justify-center text-xs text-slate-300 z-10">
                読み込み中...
              </div>
            )}
            <canvas
              ref={canvasRef}
              className="max-w-none shadow-md bg-white"
              style={{ width: zoom === 1 ? '100%' : undefined, height: 'auto' }}
            />
          </>
        )}
      </div>
    </div>
  );
}
