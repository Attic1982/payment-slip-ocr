'use client';

import { useState } from 'react';
import { FileSpreadsheet, X } from 'lucide-react';
import type { ExcelBaseColumn, ExcelExportColumn, ExcelExtraColumn } from '@/shared/types';

export const BASE_EXCEL_OPTIONS: { id: ExcelBaseColumn; label: string }[] = [
  { id: 'attendance_no', label: '出席番号' },
  { id: 'student_name', label: '生徒氏名' },
  { id: 'expected_amount', label: '振込予定額' },
  { id: 'total_paid', label: '実際の振込額' },
  { id: 'diff_amount', label: '差額' },
  { id: 'payment_status', label: 'ステータス' },
  { id: 'latest_payment_date', label: '振込日' },
  { id: 'memo', label: '備考' },
];

export const EXTRA_EXCEL_OPTIONS: { id: ExcelExtraColumn; label: string }[] = [
  { id: 'kana', label: 'ふりがな' },
  { id: 'class_name', label: 'クラス名' },
  { id: 'payment_count', label: '入金回数' },
  { id: 'student_memo', label: '生徒備考' },
  { id: 'ocr_name', label: 'OCR読取氏名' },
  { id: 'ocr_billed_amount', label: 'OCR請求額' },
];

const ALL_COLUMN_IDS: ExcelExportColumn[] = [
  ...BASE_EXCEL_OPTIONS.map((o) => o.id),
  ...EXTRA_EXCEL_OPTIONS.map((o) => o.id),
];

const DEFAULT_SELECTED: ExcelExportColumn[] = BASE_EXCEL_OPTIONS.map((o) => o.id);

interface ExcelExportModalProps {
  schoolName: string;
  exporting: boolean;
  onClose: () => void;
  onConfirm: (columns: ExcelExportColumn[]) => void;
}

export function ExcelExportModal({
  schoolName,
  exporting,
  onClose,
  onConfirm,
}: ExcelExportModalProps) {
  const [selected, setSelected] = useState<Set<ExcelExportColumn>>(() => new Set(DEFAULT_SELECTED));

  const toggle = (id: ExcelExportColumn) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // 表示順序を維持した配列に整形
  const orderedSelected = ALL_COLUMN_IDS.filter((id) => selected.has(id));

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Excelシート書き出し項目を選択（{schoolName}）
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-500 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-600">
              クラス別シートに出力する列を今回の出力ごとに選べます（集計シートは常に出力されます）。
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelected(new Set(DEFAULT_SELECTED))}
              className="px-2.5 py-1 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-medium"
            >
              標準（基本8項目）
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set(ALL_COLUMN_IDS))}
              className="px-2.5 py-1 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 font-medium"
            >
              すべて選択
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-600"
            >
              すべて解除
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <div className="text-[11px] font-bold text-slate-700 mb-1.5">基本項目</div>
              <div className="grid grid-cols-2 gap-2 bg-slate-50 border border-slate-200 rounded-md p-3">
                {BASE_EXCEL_OPTIONS.map((opt) => (
                  <label key={opt.id} className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selected.has(opt.id)}
                      onChange={() => toggle(opt.id)}
                      className="rounded"
                    />
                    <span className="text-slate-800">{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-bold text-slate-700 mb-1.5">追加項目</div>
              <div className="grid grid-cols-2 gap-2 bg-slate-50 border border-slate-200 rounded-md p-3">
                {EXTRA_EXCEL_OPTIONS.map((opt) => (
                  <label key={opt.id} className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selected.has(opt.id)}
                      onChange={() => toggle(opt.id)}
                      className="rounded"
                    />
                    <span className="text-slate-800">{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-medium"
            >
              キャンセル
            </button>
            <button
              type="button"
              disabled={exporting || orderedSelected.length === 0}
              onClick={() => onConfirm(orderedSelected)}
              className="px-4 py-2 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 font-semibold flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {exporting ? '書き出し中...' : `この項目でExcelシートを書き出す (${orderedSelected.length}列)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
