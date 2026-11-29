'use client';

import { useEffect, useRef, useState } from 'react';
import { Sparkles, Upload, X, Trash2, Save, Eye, EyeOff } from 'lucide-react';
import type { School } from '@/shared/types';
import {
  buildLayoutOcrHint,
  DEFAULT_LAYOUT_TEMPLATE,
  mergeWithDefaultTemplate,
  type SchoolLayoutTemplate,
  type SchoolTemplateRecord,
  type TemplateRect,
} from '@/shared/template';
import { appDataUrl, renderFileFirstPageToDataUrl } from '@/utils/pdf-renderer';

type RectFieldKey = keyof SchoolLayoutTemplate;

const FIELD_META: {
  key: RectFieldKey;
  label: string;
  color: string;
  group: 'crop' | 'redact' | 'hint';
}[] = [
  { key: 'cropName', label: '氏名欄クロップ（検品表示）', color: '#2563eb', group: 'crop' },
  { key: 'cropAmount1', label: '請求額（上部金額欄）', color: '#059669', group: 'crop' },
  { key: 'cropAmount3', label: '実入金額（右下機械印字）', color: '#10b981', group: 'crop' },
  { key: 'redactAddress', label: '住所黒塗り範囲', color: '#dc2626', group: 'redact' },
  { key: 'redactPhone', label: '電話番号黒塗り範囲', color: '#ea580c', group: 'redact' },
  { key: 'redactPayerName', label: '依頼人名黒塗り（AI送信時のみ）', color: '#9333ea', group: 'redact' },
  { key: 'fieldSchool', label: '学校名位置ヒント', color: '#0284c7', group: 'hint' },
  { key: 'fieldClass', label: 'クラス位置ヒント', color: '#0891b2', group: 'hint' },
  { key: 'fieldStudentName', label: '生徒氏名位置ヒント', color: '#4f46e5', group: 'hint' },
  { key: 'fieldPaymentDate', label: '取扱年月日（振込日）ヒント', color: '#d97706', group: 'hint' },
];

interface TemplateEditorModalProps {
  school: School;
  existing: SchoolTemplateRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export function TemplateEditorModal({
  school,
  existing,
  onClose,
  onSaved,
}: TemplateEditorModalProps) {
  const [layout, setLayout] = useState<SchoolLayoutTemplate>(() =>
    existing ? mergeWithDefaultTemplate(existing.layout) : mergeWithDefaultTemplate(DEFAULT_LAYOUT_TEMPLATE),
  );
  const [ocrHint, setOcrHint] = useState<string>(() =>
    existing?.ocr_hint ?? buildLayoutOcrHint(DEFAULT_LAYOUT_TEMPLATE),
  );
  const [newSampleDataUrl, setNewSampleDataUrl] = useState<string | null>(null);
  const [selectedField, setSelectedField] = useState<RectFieldKey>('redactAddress');
  const [showMaskedPreview, setShowMaskedPreview] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const imgBoxRef = useRef<HTMLDivElement | null>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [dragCurrent, setDragCurrent] = useState<{ x: number; y: number } | null>(null);

  const previewUrl = newSampleDataUrl ?? appDataUrl(existing?.sample_image_path) ?? null;

  useEffect(() => {
    setError(null);
  }, [selectedField]);

  const handleSampleFile = async (file: File) => {
    setError(null);
    try {
      const dataUrl = await renderFileFirstPageToDataUrl(file);
      setNewSampleDataUrl(dataUrl);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'サンプル画像の読み込みに失敗しました');
    }
  };

  const handleDetectByAi = async () => {
    if (!window.electron || !previewUrl || detecting) return;
    // app-data:// URL だけの場合は fetch して DataURL 化
    setDetecting(true);
    setError(null);
    try {
      let dataUrl = newSampleDataUrl;
      if (!dataUrl && previewUrl) {
        const resp = await fetch(previewUrl);
        const blob = await resp.blob();
        dataUrl = await new Promise<string>((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.onerror = () => reject(new Error('画像データの変換に失敗しました'));
          r.readAsDataURL(blob);
        });
      }
      if (!dataUrl) return;
      const res = await window.electron.detectSlipLayout(dataUrl);
      if ('error' in res) {
        setError(res.error);
        return;
      }
      setLayout(res.layout);
      setOcrHint(res.ocrHint);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'AIレイアウト検出に失敗しました');
    } finally {
      setDetecting(false);
    }
  };

  const getRelativePoint = (clientX: number, clientY: number) => {
    const el = imgBoxRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!previewUrl) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragStart(pt);
    setDragCurrent(pt);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (pt) setDragCurrent(pt);
  };

  const handlePointerUp = () => {
    if (!dragStart || !dragCurrent) return;
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const w = Math.abs(dragCurrent.x - dragStart.x);
    const h = Math.abs(dragCurrent.y - dragStart.y);
    setDragStart(null);
    setDragCurrent(null);

    if (w >= 0.01 && h >= 0.01) {
      const nextRect: TemplateRect = {
        x: Number(x.toFixed(4)),
        y: Number(y.toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4)),
      };
      setLayout((prev) => {
        const updated = { ...prev, [selectedField]: nextRect };
        setOcrHint(buildLayoutOcrHint(updated));
        return updated;
      });
    }
  };

  const updateSelectedRect = (axis: keyof TemplateRect, pctVal: number) => {
    const val = Math.min(1, Math.max(0, pctVal / 100));
    setLayout((prev) => {
      const cur = prev[selectedField] ?? { x: 0.1, y: 0.1, w: 0.2, h: 0.1 };
      const next = { ...cur, [axis]: Number(val.toFixed(4)) };
      const updated = { ...prev, [selectedField]: next };
      setOcrHint(buildLayoutOcrHint(updated));
      return updated;
    });
  };

  const handleSave = async () => {
    if (!window.electron || saving) return;
    setSaving(true);
    setError(null);
    try {
      await window.electron.saveSchoolTemplate({
        schoolId: school.id,
        layout,
        ocrHint,
        sampleImageDataUrl: newSampleDataUrl,
      });
      await onSaved();
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'テンプレート保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.electron || saving) return;
    if (!window.confirm(`「${school.name}」の専用レイアウト設定を削除し、標準レイアウトに戻しますか？`)) {
      return;
    }
    setSaving(true);
    try {
      await window.electron.deleteSchoolTemplate(school.id);
      await onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const activeRect = layout[selectedField] ?? { x: 0, y: 0, w: 0.2, h: 0.1 };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-6xl h-[90vh] flex flex-col overflow-hidden">
        {/* ヘッダー */}
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              振込用紙レイアウト設定：{school.school_code} {school.name}
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              学校の振込用紙サンプル（PDF/画像）を読み込み、AI自動検出またはドラッグで黒塗り・項目位置を設定できます
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="bg-rose-600 text-white text-xs px-5 py-2 shrink-0">{error}</div>
        )}

        {/* 本体2ペイン */}
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* 左：画像＋矩形エディタ */}
          <div className="w-[62%] bg-slate-900 flex flex-col overflow-hidden">
            <div className="px-3 py-2 bg-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-200 shrink-0">
              <div className="flex items-center gap-2">
                <label className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  用紙サンプルを読込 (PDF/画像)
                  <input
                    type="file"
                    accept=".pdf,image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleSampleFile(f);
                      e.target.value = '';
                    }}
                  />
                </label>

                <button
                  type="button"
                  onClick={handleDetectByAi}
                  disabled={!previewUrl || detecting}
                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-semibold flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {detecting ? 'AI検出中...' : 'AIで項目位置を自動検出'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowMaskedPreview((v) => !v)}
                className="px-2.5 py-1 rounded bg-slate-700 hover:bg-slate-600 text-slate-100 flex items-center gap-1"
              >
                {showMaskedPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {showMaskedPreview ? '枠表示に戻す' : '黒塗り結果を確認'}
              </button>
            </div>

            <div className="flex-1 overflow-auto p-3 flex items-center justify-center">
              {!previewUrl ? (
                <div className="text-center text-slate-400 text-xs space-y-2">
                  <p>この学校の振込用紙サンプルがまだ読み込まれていません。</p>
                  <p>上の「用紙サンプルを読込」からPDFまたは画像を選択してください。</p>
                </div>
              ) : (
                <div
                  ref={imgBoxRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  className="relative inline-block select-none cursor-crosshair max-w-full"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewUrl}
                    alt="振込用紙サンプル"
                    draggable={false}
                    className="block max-h-[68vh] w-auto object-contain bg-white"
                  />

                  {/* SVG オーバーレイ */}
                  <svg
                    viewBox="0 0 1000 1000"
                    preserveAspectRatio="none"
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  >
                    {showMaskedPreview ? (
                      <>
                        {[layout.redactAddress, layout.redactPhone].map((r, i) => (
                          <rect
                            key={i}
                            x={r.x * 1000}
                            y={r.y * 1000}
                            width={r.w * 1000}
                            height={r.h * 1000}
                            fill="#000000"
                          />
                        ))}
                        <rect
                          x={layout.cropName.x * 1000}
                          y={layout.cropName.y * 1000}
                          width={layout.cropName.w * 1000}
                          height={layout.cropName.h * 1000}
                          fill="none"
                          stroke="#3b82f6"
                          strokeWidth="4"
                          strokeDasharray="10 6"
                        />
                      </>
                    ) : (
                      <>
                        {FIELD_META.map((meta) => {
                          const r = layout[meta.key];
                          if (!r) return null;
                          const isSel = meta.key === selectedField;
                          return (
                            <rect
                              key={meta.key}
                              x={r.x * 1000}
                              y={r.y * 1000}
                              width={r.w * 1000}
                              height={r.h * 1000}
                              fill={meta.color}
                              fillOpacity={isSel ? 0.25 : 0.08}
                              stroke={meta.color}
                              strokeWidth={isSel ? 5 : 2}
                            />
                          );
                        })}
                        {dragStart && dragCurrent && (
                          <rect
                            x={Math.min(dragStart.x, dragCurrent.x) * 1000}
                            y={Math.min(dragStart.y, dragCurrent.y) * 1000}
                            width={Math.abs(dragCurrent.x - dragStart.x) * 1000}
                            height={Math.abs(dragCurrent.y - dragStart.y) * 1000}
                            fill="#facc15"
                            fillOpacity={0.25}
                            stroke="#facc15"
                            strokeWidth="4"
                          />
                        )}
                      </>
                    )}
                  </svg>
                </div>
              )}
            </div>
          </div>

          {/* 右：項目選択＆数値微調整 */}
          <div className="w-[38%] flex flex-col overflow-y-auto p-4 space-y-3 text-xs bg-slate-50">
            <div>
              <div className="font-bold text-slate-700 mb-1.5">
                編集する項目を選択（左の画像上でドラッグして範囲指定）
              </div>
              <div className="space-y-1">
                {FIELD_META.map((meta) => (
                  <button
                    key={meta.key}
                    type="button"
                    onClick={() => setSelectedField(meta.key)}
                    className={`w-full text-left px-2.5 py-1.5 rounded border flex items-center justify-between ${
                      selectedField === meta.key
                        ? 'bg-blue-50 border-blue-500 font-bold text-blue-900'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-sm inline-block shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      {meta.label}
                    </span>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {layout[meta.key]
                        ? `${Math.round(layout[meta.key]!.x * 100)}%,${Math.round(layout[meta.key]!.y * 100)}%`
                        : '未設定'}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* 数値微調整 */}
            <div className="bg-white border border-slate-200 rounded-md p-2.5 space-y-2">
              <div className="font-semibold text-slate-700">選択項目の座標（%指定）</div>
              <div className="grid grid-cols-4 gap-2">
                {(['x', 'y', 'w', 'h'] as const).map((axis) => (
                  <label key={axis} className="block">
                    <span className="text-[10px] text-slate-500 uppercase">{axis} (%)</span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="100"
                      value={Number((activeRect[axis] * 100).toFixed(1))}
                      onChange={(e) => updateSelectedRect(axis, Number(e.target.value))}
                      className="w-full border border-slate-300 rounded px-1.5 py-1 tabular-nums"
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* AIヒント */}
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                AI向け読み取り位置ガイド（自動生成・編集可）
              </label>
              <textarea
                rows={5}
                value={ocrHint}
                onChange={(e) => setOcrHint(e.target.value)}
                className="w-full border border-slate-300 rounded-md p-2 font-mono text-[11px] bg-white"
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              {existing ? (
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={saving}
                  className="px-3 py-2 rounded-md border border-rose-300 bg-white text-rose-700 hover:bg-rose-50 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  標準に戻す
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const def = mergeWithDefaultTemplate(DEFAULT_LAYOUT_TEMPLATE);
                    setLayout(def);
                    setOcrHint(buildLayoutOcrHint(def));
                  }}
                  className="px-3 py-2 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                >
                  標準値をセット
                </button>
              )}

              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="flex-1 py-2 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 font-bold flex items-center justify-center gap-1.5"
              >
                <Save className="w-4 h-4" />
                {saving ? '保存中...' : 'テンプレートを保存'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
