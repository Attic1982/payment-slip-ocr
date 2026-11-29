'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  ArrowLeft,
  FileSpreadsheet,
  School as SchoolIcon,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
} from 'lucide-react';
import type {
  ExcelExportColumn,
  PaymentReviewItem,
  School,
  SchoolProgress,
  StudentPaymentSummary,
} from '@/shared/types';
import { ExcelExportModal } from './ExcelExportModal';

interface LedgerScreenProps {
  fiscalYear: number;
  onExportExcel?: (school: School) => void;
}

export function LedgerScreen({ fiscalYear, onExportExcel }: LedgerScreenProps) {
  const [schools, setSchools] = useState<SchoolProgress[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [onlyUnpaid, setOnlyUnpaid] = useState(false);
  const [onlyReview, setOnlyReview] = useState(false);

  // 詳細画面（学校クリック時）
  const [selectedSchoolId, setSelectedSchoolId] = useState<number | null>(null);
  const [detailSchool, setDetailSchool] = useState<School | null>(null);
  const [detailRows, setDetailRows] = useState<StudentPaymentSummary[]>([]);
  const [detailPayments, setDetailPayments] = useState<PaymentReviewItem[]>([]);
  const [activeClass, setActiveClass] = useState<string>('ALL');
  const [showExportModal, setShowExportModal] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [detailNotice, setDetailNotice] = useState<{
    type: 'success' | 'error';
    text: string;
    outputPath?: string;
  } | null>(null);

  const loadList = useCallback(async () => {
    if (!window.electron) return;
    setLoading(true);
    try {
      const list = await window.electron.getSchoolProgress(fiscalYear);
      setSchools(list);
    } finally {
      setLoading(false);
    }
  }, [fiscalYear]);

  const loadDetail = useCallback(
    async (schoolId: number) => {
      if (!window.electron) return;
      setLoading(true);
      try {
        const res = await window.electron.getSchoolDetail({ schoolId, fiscalYear });
        setDetailSchool(res.school);
        setDetailRows(res.summary);
        setDetailPayments(res.payments ?? []);
        setActiveClass('ALL');
      } finally {
        setLoading(false);
      }
    },
    [fiscalYear],
  );

  useEffect(() => {
    setSelectedSchoolId(null);
    loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedSchoolId !== null) {
      loadDetail(selectedSchoolId);
    }
  }, [selectedSchoolId, loadDetail]);

  const filteredSchools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return schools.filter((s) => {
      if (q && !s.school_name.toLowerCase().includes(q) && !s.school_code.toLowerCase().includes(q)) {
        return false;
      }
      if (onlyUnpaid && s.unpaid_count === 0) return false;
      if (onlyReview && s.review_count === 0 && s.pending_auto_count === 0) return false;
      return true;
    });
  }, [schools, query, onlyUnpaid, onlyReview]);

  // クラス一覧（class_order 順）
  const classList = useMemo(() => {
    const map = new Map<string, { class_name: string; class_order: number; count: number; paid: number }>();
    for (const r of detailRows) {
      const cur = map.get(r.class_name) ?? {
        class_name: r.class_name,
        class_order: r.class_order,
        count: 0,
        paid: 0,
      };
      cur.count += 1;
      if (r.payment_status === '入金済') cur.paid += 1;
      map.set(r.class_name, cur);
    }
    return [...map.values()].sort(
      (a, b) => a.class_order - b.class_order || a.class_name.localeCompare(b.class_name, 'ja'),
    );
  }, [detailRows]);

  const visibleRows = useMemo(
    () => (activeClass === 'ALL' ? detailRows : detailRows.filter((r) => r.class_name === activeClass)),
    [detailRows, activeClass],
  );

  const handleExportClick = () => {
    if (!detailSchool || exporting) return;
    if (onExportExcel) {
      onExportExcel(detailSchool);
      return;
    }
    setShowExportModal(true);
  };

  const handleConfirmExport = async (columns: ExcelExportColumn[]) => {
    if (!detailSchool || exporting || !window.electron) return;
    setExporting(true);
    try {
      const res = await window.electron.exportSchoolExcel({
        schoolId: detailSchool.id,
        fiscalYear,
        columns,
      });
      if (res.canceled || !res.outputPath) return;
      setShowExportModal(false);
      setDetailNotice({
        type: 'success',
        text: `Excelシートを書き出しました（${res.sheetCount ?? 0}シート / ${res.studentCount ?? 0}名）: ${res.outputPath}`,
        outputPath: res.outputPath,
      });
    } catch (e: unknown) {
      setShowExportModal(false);
      setDetailNotice({
        type: 'error',
        text: e instanceof Error ? e.message : 'Excelシート書き出しに失敗しました',
      });
    } finally {
      setExporting(false);
    }
  };

  // --- 学校詳細ビュー ---
  if (selectedSchoolId !== null) {
    const totalStudents = detailRows.length;
    const paidCount = detailRows.filter((r) => r.payment_status === '入金済').length;
    const unpaidCount = detailRows.filter((r) => r.payment_status === '未納').length;
    const mismatchCount = detailRows.filter((r) => r.payment_status === '過不足あり').length;
    const rate = totalStudents > 0 ? Math.round((paidCount / totalStudents) * 100) : 0;

    return (
      <div className="flex flex-col h-full overflow-hidden">
        <div className="bg-white border-b border-slate-200 px-5 py-3 shrink-0 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setSelectedSchoolId(null);
                loadList();
              }}
              className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 text-xs font-medium flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              学校一覧へ戻る
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-slate-500">{detailSchool?.school_code}</span>
                <h2 className="text-base font-bold text-slate-900">{detailSchool?.name ?? '読込中...'}</h2>
              </div>
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                {totalStudents === 0 && detailPayments.length > 0
                  ? `名簿未登録（暫定読取 ${detailPayments.length}件）`
                  : `対象 ${totalStudents}名 ・ 入金済 ${paidCount}名 (${rate}%) ・ 未納 ${unpaidCount}名 ・ 過不足 ${mismatchCount}名`}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => loadDetail(selectedSchoolId)}
              className="p-2 rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
              title="再読み込み"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleExportClick}
              disabled={exporting}
              className="px-3.5 py-2 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5 shadow-sm"
            >
              <FileSpreadsheet className="w-4 h-4" />
              {exporting ? '書き出し中...' : 'Excelシート書き出し'}
            </button>
          </div>
        </div>

        {detailNotice && (
          <div
            className={`text-xs px-5 py-2 shrink-0 flex items-center justify-between gap-3 ${
              detailNotice.type === 'success' ? 'bg-emerald-700 text-white' : 'bg-rose-700 text-white'
            }`}
          >
            <span className="truncate">{detailNotice.text}</span>
            <div className="flex items-center gap-2 shrink-0">
              {detailNotice.outputPath && (
                <button
                  type="button"
                  onClick={() => window.electron?.showInFolder(detailNotice.outputPath!)}
                  className="px-2.5 py-1 rounded bg-white/15 hover:bg-white/25 font-semibold flex items-center gap-1"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  フォルダを開く
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailNotice(null)}
                className="px-2 py-1 rounded hover:bg-white/15"
              >
                閉じる
              </button>
            </div>
          </div>
        )}

        {/* クラス別タブ */}
        <div className="bg-slate-50 border-b border-slate-200 px-5 py-2 shrink-0 flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveClass('ALL')}
            className={`px-3 py-1 rounded-md text-xs font-semibold shrink-0 ${
              activeClass === 'ALL'
                ? 'bg-blue-600 text-white'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            全クラス ({totalStudents})
          </button>
          {classList.map((c) => (
            <button
              key={c.class_name}
              type="button"
              onClick={() => setActiveClass(c.class_name)}
              className={`px-3 py-1 rounded-md text-xs font-semibold shrink-0 ${
                activeClass === c.class_name
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {/^\d+$/.test(c.class_name) ? `${c.class_name}組` : c.class_name} ({c.paid}/{c.count})
            </button>
          ))}
        </div>

        {/* 生徒一覧テーブル（名簿未登録時は暫定データ一覧を表示） */}
        <div className="flex-1 overflow-auto bg-white">
          {totalStudents === 0 && detailPayments.length > 0 ? (
            <div>
              <div className="bg-amber-50 border-b border-amber-200 px-5 py-2 text-xs text-amber-900">
                名簿未登録のため、振込用紙OCRから取得した暫定データを表示しています（名簿インポート後に自動で紐づきます）。
              </div>
              <table className="w-full text-xs border-collapse">
                <thead className="bg-slate-100 sticky top-0 z-10 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 text-left font-semibold w-20">ID / 頁</th>
                    <th className="py-2.5 px-3 text-left font-semibold w-24">OCRクラス</th>
                    <th className="py-2.5 px-3 text-left font-semibold">暫定氏名（OCR）</th>
                    <th className="py-2.5 px-3 text-right font-semibold w-28">請求額</th>
                    <th className="py-2.5 px-3 text-right font-semibold w-28">入金額</th>
                    <th className="py-2.5 px-3 text-center font-semibold w-28">振込日</th>
                    <th className="py-2.5 px-3 text-center font-semibold w-24">状態</th>
                    <th className="py-2.5 px-3 text-left font-semibold">備考 / 理由</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {detailPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-2 px-3 text-slate-500 tabular-nums">
                        #{p.id} {p.pdf_page_no ? `p.${p.pdf_page_no}` : ''}
                      </td>
                      <td className="py-2 px-3 text-slate-700">{p.ocr_class_text || '-'}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">
                        <span className="inline-flex px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold mr-1.5">
                          暫定
                        </span>
                        {p.ocr_name || '(読取なし)'}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums text-slate-600">
                        {p.ocr_billed_amount !== null ? `¥${p.ocr_billed_amount.toLocaleString('ja-JP')}` : '-'}
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold text-slate-900">
                        {p.paid_amount !== null ? `¥${p.paid_amount.toLocaleString('ja-JP')}` : '-'}
                      </td>
                      <td className="py-2 px-3 text-center tabular-nums text-slate-600">
                        {p.payment_date ?? '-'}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <span className="inline-flex px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                          {p.status === 'APPROVED' ? '承認済' : p.status === 'AUTO_MATCH' ? '自動一致' : '要確認'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-600">
                        {[p.memo, p.review_reason].filter(Boolean).join(' / ')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-100 sticky top-0 z-10 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 text-left font-semibold w-24">クラス</th>
                <th className="py-2.5 px-3 text-right font-semibold w-16">番号</th>
                <th className="py-2.5 px-3 text-left font-semibold">生徒氏名</th>
                <th className="py-2.5 px-3 text-right font-semibold w-28">振込予定額</th>
                <th className="py-2.5 px-3 text-right font-semibold w-28">実際の振込額</th>
                <th className="py-2.5 px-3 text-right font-semibold w-24">差額</th>
                <th className="py-2.5 px-3 text-center font-semibold w-24">ステータス</th>
                <th className="py-2.5 px-3 text-center font-semibold w-28">最新振込日</th>
                <th className="py-2.5 px-3 text-left font-semibold">備考</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {visibleRows.map((r) => (
                <tr key={r.student_id} className="hover:bg-slate-50">
                  <td className="py-2 px-3 text-slate-700">
                    {/^\d+$/.test(r.class_name) ? `${r.class_name}組` : r.class_name}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums text-slate-600">{r.attendance_no}</td>
                  <td className="py-2 px-3 font-medium text-slate-900">{r.name}</td>
                  <td className="py-2 px-3 text-right tabular-nums text-slate-700">
                    {r.expected_amount !== null ? `¥${r.expected_amount.toLocaleString('ja-JP')}` : '-'}
                  </td>
                  <td className="py-2 px-3 text-right tabular-nums font-semibold text-slate-900">
                    {r.payment_count > 0 ? `¥${r.total_paid.toLocaleString('ja-JP')}` : '-'}
                  </td>
                  <td
                    className={`py-2 px-3 text-right tabular-nums font-semibold ${
                      r.payment_count === 0
                        ? 'text-slate-400'
                        : r.diff_amount === 0
                          ? 'text-slate-600'
                          : 'text-orange-600'
                    }`}
                  >
                    {r.payment_count > 0 && r.expected_amount !== null
                      ? `${r.diff_amount > 0 ? '+' : ''}${r.diff_amount.toLocaleString('ja-JP')}`
                      : '-'}
                  </td>
                  <td className="py-2 px-3 text-center">
                    {r.payment_status === '入金済' ? (
                      <span className="inline-flex px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                        入金済
                      </span>
                    ) : r.payment_status === '過不足あり' ? (
                      <span className="inline-flex px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 font-semibold">
                        過不足あり
                      </span>
                    ) : (
                      <span className="inline-flex px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">
                        未納
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-3 text-center tabular-nums text-slate-600">
                    {r.latest_payment_date ?? '-'}
                  </td>
                  <td className="py-2 px-3 text-slate-600">
                    {[r.memo, r.payment_memos].filter(Boolean).join(' / ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
        </div>

        {showExportModal && detailSchool && (
          <ExcelExportModal
            schoolName={detailSchool.name}
            exporting={exporting}
            onClose={() => setShowExportModal(false)}
            onConfirm={handleConfirmExport}
          />
        )}
      </div>
    );
  }

  // --- 学校一覧ビュー ---
  const totalSchools = schools.length;
  const totalStudentsAll = schools.reduce((a, b) => a + b.student_count, 0);
  const totalPaidAll = schools.reduce((a, b) => a + b.paid_count, 0);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="bg-white border-b border-slate-200 px-5 py-3 shrink-0 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">学校別・入金台帳（{fiscalYear}年度）</h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            登録 {totalSchools}校 ・ 対象児童/生徒 {totalStudentsAll.toLocaleString('ja-JP')}名 ・ 入金済{' '}
            {totalPaidAll.toLocaleString('ja-JP')}名
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="学校名・コードで検索..."
              className="text-xs border border-slate-300 rounded-md pl-8 pr-3 py-1.5 w-52 bg-white"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 bg-slate-100 px-2.5 py-1.5 rounded-md cursor-pointer">
            <input
              type="checkbox"
              checked={onlyUnpaid}
              onChange={(e) => setOnlyUnpaid(e.target.checked)}
              className="rounded"
            />
            未納あり
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 bg-slate-100 px-2.5 py-1.5 rounded-md cursor-pointer">
            <input
              type="checkbox"
              checked={onlyReview}
              onChange={(e) => setOnlyReview(e.target.checked)}
              className="rounded"
            />
            要確認あり
          </label>
          <button
            type="button"
            onClick={loadList}
            className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
            title="再読み込み"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 bg-slate-50">
        {filteredSchools.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-400 text-sm">
            <SchoolIcon className="w-10 h-10 mb-2 text-slate-300" />
            <p>該当する学校がありません</p>
            <p className="text-xs mt-1">「名簿・設定」画面から名簿Excelをインポートしてください</p>
          </div>
        ) : (
          <div className="bg-white rounded-lg border border-slate-200 overflow-hidden shadow-xs">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-100 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 text-left font-semibold w-20">コード</th>
                  <th className="py-2.5 px-3 text-left font-semibold">学校名</th>
                  <th className="py-2.5 px-3 text-right font-semibold w-20">対象</th>
                  <th className="py-2.5 px-3 text-right font-semibold w-20">入金済</th>
                  <th className="py-2.5 px-3 text-right font-semibold w-20">未納</th>
                  <th className="py-2.5 px-3 text-right font-semibold w-20">過不足</th>
                  <th className="py-2.5 px-3 text-left font-semibold w-44">入金率</th>
                  <th className="py-2.5 px-3 text-center font-semibold w-28">検品待ち</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredSchools.map((s) => {
                  const rate = s.student_count > 0 ? Math.round((s.paid_count / s.student_count) * 100) : 0;
                  return (
                    <tr
                      key={s.school_id}
                      onClick={() => setSelectedSchoolId(s.school_id)}
                      className="hover:bg-blue-50/60 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3 font-mono text-slate-500">{s.school_code}</td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{s.school_name}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-slate-700">{s.student_count}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-emerald-700">
                        {s.paid_count}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-slate-700">{s.unpaid_count}</td>
                      <td
                        className={`py-2.5 px-3 text-right tabular-nums font-semibold ${
                          s.mismatch_count > 0 ? 'text-orange-600' : 'text-slate-400'
                        }`}
                      >
                        {s.mismatch_count}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 rounded-full"
                              style={{ width: `${rate}%` }}
                            />
                          </div>
                          <span className="w-9 text-right tabular-nums font-semibold text-slate-700">
                            {rate}%
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {s.review_count > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                            <AlertTriangle className="w-3 h-3" />
                            要確認 {s.review_count}
                          </span>
                        ) : s.pending_auto_count > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                            <CheckCircle2 className="w-3 h-3" />
                            自動 {s.pending_auto_count}
                          </span>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
