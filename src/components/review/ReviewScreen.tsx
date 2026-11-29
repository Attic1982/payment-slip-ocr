'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import {
  Upload,
  CheckCircle2,
  AlertTriangle,
  CheckCheck,
  Search,
  PauseCircle,
  Ban,
  Trash2,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import type {
  PaymentReviewItem,
  PaymentStatus,
  ReviewSummary,
  School,
  Student,
} from '@/shared/types';
import type { SchoolTemplateRecord } from '@/shared/template';
import { appDataUrl, processPdfFileForIngest, type IngestProgress } from '@/utils/pdf-renderer';
import { PdfPreviewPane } from './PdfPreviewPane';

type ReviewTab = 'NEEDS_REVIEW' | 'AUTO_MATCH' | 'APPROVED';

interface ReviewScreenProps {
  fiscalYear: number;
  pendingOpenFiles: { name: string; content: Uint8Array }[];
  onConsumeOpenFiles: () => void;
  onSummaryChange?: (summary: ReviewSummary) => void;
}

const EMPTY_SUMMARY: ReviewSummary = {
  todayAutoCount: 0,
  todayReviewCount: 0,
  todayApprovedCount: 0,
  totalAutoCount: 0,
  totalReviewCount: 0,
  totalApprovedCount: 0,
};

function statusBadge(item: PaymentReviewItem) {
  if (item.status === 'AUTO_MATCH') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
        自動一致
      </span>
    );
  }
  if (item.status === 'APPROVED') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-sky-100 text-sky-800">
        承認済
      </span>
    );
  }
  const reason = item.review_reason ?? '';
  if (reason.includes('学校不明') || reason.includes('名簿不一致') || reason.includes('金額読取不可')) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-rose-100 text-rose-800">
        要確認
      </span>
    );
  }
  if (reason.includes('差額') || reason.includes('既入金')) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-orange-100 text-orange-800">
        要確認
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
      要確認
    </span>
  );
}

export function ReviewScreen({
  fiscalYear,
  pendingOpenFiles,
  onConsumeOpenFiles,
  onSummaryChange,
}: ReviewScreenProps) {
  const [activeTab, setActiveTab] = useState<ReviewTab>('NEEDS_REVIEW');
  const [schoolFilter, setSchoolFilter] = useState<string>('ALL');
  const [selectedTemplateSchoolId, setSelectedTemplateSchoolId] = useState<string>('AUTO');
  const [templates, setTemplates] = useState<SchoolTemplateRecord[]>([]);
  const [schools, setSchools] = useState<School[]>([]);
  const [items, setItems] = useState<PaymentReviewItem[]>([]);
  const [summary, setSummary] = useState<ReviewSummary>(EMPTY_SUMMARY);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  // 取込進捗
  const [ingesting, setIngesting] = useState(false);
  const [progress, setProgress] = useState<IngestProgress | null>(null);

  // トースト通知
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const showToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast || toast.type === 'error') return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // 右ペインの編集フォーム状態
  const [editSchoolId, setEditSchoolId] = useState<number | null>(null);
  const [editStudentId, setEditStudentId] = useState<number | null>(null);
  const [editStudentLabel, setEditStudentLabel] = useState<string>('');
  const [studentQuery, setStudentQuery] = useState<string>('');
  const [studentCandidates, setStudentCandidates] = useState<Student[]>([]);
  const [showStudentDropdown, setShowStudentDropdown] = useState(false);
  const [editPaidAmount, setEditPaidAmount] = useState<string>('');
  const [editPaymentDate, setEditPaymentDate] = useState<string>('');
  const [editMemo, setEditMemo] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<
    | { mode: 'single'; item: PaymentReviewItem }
    | { mode: 'bulk'; ids: number[]; label: string }
    | null
  >(null);

  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId],
  );

  const loadData = useCallback(
    async (keepSelectionId?: number | null) => {
      if (!window.electron) return;
      setLoading(true);
      try {
        const statuses: PaymentStatus[] = [activeTab];
        const filterSchoolId =
          schoolFilter === 'ALL'
            ? undefined
            : schoolFilter === 'UNASSIGNED'
              ? null
              : Number(schoolFilter);

        const [schoolList, reviewList, sum, tplList] = await Promise.all([
          window.electron.listSchools(),
          window.electron.listReviewItems({
            fiscal_year: fiscalYear,
            statuses,
            school_id: filterSchoolId,
          }),
          window.electron.getReviewSummary(fiscalYear),
          window.electron.listSchoolTemplates(),
        ]);

        setSchools(schoolList);
        setTemplates(tplList);
        setItems(reviewList);
        setSummary(sum);
        onSummaryChange?.(sum);

        setSelectedId((prev) => {
          const target = keepSelectionId !== undefined ? keepSelectionId : prev;
          if (target !== null && reviewList.some((r) => r.id === target)) return target;
          return reviewList.length > 0 ? reviewList[0].id : null;
        });
      } finally {
        setLoading(false);
      }
    },
    [activeTab, fiscalYear, schoolFilter, onSummaryChange],
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  // 選択行が変わったら右ペインの編集フォームを同期
  useEffect(() => {
    if (!selectedItem) {
      setEditSchoolId(null);
      setEditStudentId(null);
      setEditStudentLabel('');
      setStudentQuery('');
      setStudentCandidates([]);
      setEditPaidAmount('');
      setEditPaymentDate('');
      setEditMemo('');
      return;
    }
    setEditSchoolId(selectedItem.school_id);
    setEditStudentId(selectedItem.student_id);
    setEditStudentLabel(
      selectedItem.student_name
        ? `${selectedItem.student_class_name ?? ''}組 ${selectedItem.student_attendance_no ?? ''}番 ${selectedItem.student_name}`
        : '',
    );
    setStudentQuery('');
    setShowStudentDropdown(false);
    setEditPaidAmount(
      selectedItem.paid_amount !== null ? String(selectedItem.paid_amount) : '',
    );
    setEditPaymentDate(selectedItem.payment_date ?? '');
    setEditMemo(selectedItem.memo ?? '');

    // スクロール追従
    const el = rowRefs.current.get(selectedItem.id);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [selectedItem]);

  // 生徒あいまい検索
  useEffect(() => {
    let cancelled = false;
    async function runSearch() {
      if (!window.electron || editSchoolId === null) {
        setStudentCandidates([]);
        return;
      }
      const list = await window.electron.searchStudents({
        schoolId: editSchoolId,
        query: studentQuery,
        fiscalYear,
        limit: 25,
      });
      if (!cancelled) setStudentCandidates(list);
    }
    runSearch();
    return () => {
      cancelled = true;
    };
  }, [editSchoolId, studentQuery, fiscalYear]);

  // PDF取込処理（複数日分まとめ読み込み対応：ファイル名順に連続処理、1ファイルエラーでも継続）
  const runIngestFiles = useCallback(
    async (files: { name: string; bytes: Uint8Array }[]) => {
      if (ingesting || files.length === 0) return;
      setIngesting(true);
      let totalAuto = 0;
      let totalReview = 0;
      const allErrors: string[] = [];
      const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, 'ja'));
      const tplMap = new Map<number, SchoolTemplateRecord>(
        templates.map((t) => [t.school_id, t]),
      );
      const forcedTemplate =
        selectedTemplateSchoolId !== 'AUTO'
          ? tplMap.get(Number(selectedTemplateSchoolId)) ?? null
          : null;
      const schoolEntries = schools.map((s) => ({
        id: s.id,
        name: s.name,
        short_names: s.short_names,
      }));

      try {
        for (let idx = 0; idx < sorted.length; idx++) {
          const f = sorted[idx];
          try {
            const res = await processPdfFileForIngest(
              f.name,
              f.bytes,
              fiscalYear,
              (p) => {
                setProgress(p);
              },
              {
                forcedTemplate,
                templatesBySchoolId: tplMap,
                schools: schoolEntries,
                fileIndex: idx + 1,
                totalFiles: sorted.length,
              },
            );
            totalAuto += res.results.filter((r) => r.payment.status === 'AUTO_MATCH').length;
            totalReview += res.results.filter((r) => r.payment.status !== 'AUTO_MATCH').length;
            allErrors.push(...res.errors.map((err) => `${f.name} ${err}`));
          } catch (fileErr: unknown) {
            const msg = fileErr instanceof Error ? fileErr.message : String(fileErr);
            allErrors.push(`${f.name}: ${msg}`);
          }
        }
        if (allErrors.length > 0) {
          showToast(
            'error',
            `取込完了（${sorted.length}ファイル / 自動一致 ${totalAuto}件 / 要確認 ${totalReview}件 / エラー ${allErrors.length}件）: ${allErrors[0]}`,
          );
        } else {
          showToast(
            'success',
            `取込完了（${sorted.length}ファイル）：自動一致 ${totalAuto}件 / 要確認 ${totalReview}件`,
          );
        }
        await loadData();
      } catch (e: unknown) {
        showToast('error', e instanceof Error ? e.message : 'PDF取込に失敗しました');
      } finally {
        setIngesting(false);
        setProgress(null);
      }
    },
    [fiscalYear, ingesting, loadData, schools, selectedTemplateSchoolId, showToast, templates],
  );

  // メニュー「ファイル → PDFを開く」からの取込（複数ファイル対応）
  useEffect(() => {
    if (!pendingOpenFiles || pendingOpenFiles.length === 0) return;
    const files = pendingOpenFiles;
    onConsumeOpenFiles();
    runIngestFiles(files.map((f) => ({ name: f.name, bytes: new Uint8Array(f.content) })));
  }, [pendingOpenFiles, onConsumeOpenFiles, runIngestFiles]);

  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      const pdfs = acceptedFiles.filter((f) => f.name.toLowerCase().endsWith('.pdf'));
      if (pdfs.length === 0) return;
      const loaded = await Promise.all(
        pdfs.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })),
      );
      await runIngestFiles(loaded);
    },
    [runIngestFiles],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'] },
    disabled: ingesting,
  });

  // 次の行のIDを事前計算（承認・無視後に自動フォーカス移動するため）
  const getNextSelectionId = useCallback(
    (currentId: number): number | null => {
      const idx = items.findIndex((i) => i.id === currentId);
      if (idx === -1) return null;
      if (idx + 1 < items.length) return items[idx + 1].id;
      if (idx - 1 >= 0) return items[idx - 1].id;
      return null;
    },
    [items],
  );

  const handleApprove = useCallback(async () => {
    if (!window.electron || !selectedItem || saving) return;
    const paid = editPaidAmount.trim() === '' ? null : Number(editPaidAmount.replace(/,/g, ''));
    if (editSchoolId === null || editStudentId === null) {
      showToast('error', '承認するには学校と生徒を選択してください');
      return;
    }
    if (paid === null || !Number.isFinite(paid)) {
      showToast('error', '確定金額を正しく入力してください');
      return;
    }
    setSaving(true);
    try {
      const nextId = getNextSelectionId(selectedItem.id);
      const res = await window.electron.approvePayment({
        paymentId: selectedItem.id,
        schoolId: editSchoolId,
        studentId: editStudentId,
        paidAmount: paid,
        paymentDate: editPaymentDate.trim() || null,
        memo: editMemo.trim() || null,
      });
      if (res.aliasLearned) {
        showToast('success', `承認しました（「${selectedItem.ocr_name}」を別名辞書に学習）`);
      } else {
        showToast('success', '承認しました');
      }
      await loadData(nextId);
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : '承認に失敗しました');
    } finally {
      setSaving(false);
    }
  }, [
    editMemo,
    editPaidAmount,
    editPaymentDate,
    editSchoolId,
    editStudentId,
    getNextSelectionId,
    loadData,
    saving,
    selectedItem,
    showToast,
  ]);

  const handleHold = useCallback(async () => {
    if (!window.electron || !selectedItem || saving) return;
    const paid = editPaidAmount.trim() === '' ? null : Number(editPaidAmount.replace(/,/g, ''));
    setSaving(true);
    try {
      await window.electron.holdPayment({
        paymentId: selectedItem.id,
        schoolId: editSchoolId,
        studentId: editStudentId,
        paidAmount: Number.isFinite(paid) ? paid : null,
        paymentDate: editPaymentDate.trim() || null,
        memo: editMemo.trim() || null,
        reviewReason: selectedItem.review_reason || '保留',
      });
      showToast('info', '保留として保存しました');
      await loadData(selectedItem.id);
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  }, [
    editMemo,
    editPaidAmount,
    editPaymentDate,
    editSchoolId,
    editStudentId,
    loadData,
    saving,
    selectedItem,
    showToast,
  ]);

  const handleIgnore = useCallback(async () => {
    if (!window.electron || !selectedItem || saving) return;
    setSaving(true);
    try {
      const nextId = getNextSelectionId(selectedItem.id);
      await window.electron.ignorePayment({
        paymentId: selectedItem.id,
        memo: editMemo.trim() || '検品画面で無視',
      });
      showToast('info', '伝票を無視（対象外）にしました');
      await loadData(nextId);
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : '操作に失敗しました');
    } finally {
      setSaving(false);
    }
  }, [editMemo, getNextSelectionId, loadData, saving, selectedItem, showToast]);

  const handleBulkApprove = useCallback(async () => {
    if (!window.electron || saving) return;
    setSaving(true);
    try {
      const ids = items.filter((i) => i.status === 'AUTO_MATCH').map((i) => i.id);
      if (ids.length === 0) return;
      const { approvedCount } = await window.electron.bulkApproveAutoMatches({
        fiscalYear,
        paymentIds: ids,
      });
      showToast('success', `自動一致 ${approvedCount}件を一括承認しました`);
      await loadData();
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : '一括承認に失敗しました');
    } finally {
      setSaving(false);
    }
  }, [fiscalYear, items, loadData, saving, showToast]);

  const handleReconcile = useCallback(async () => {
    if (!window.electron || saving) return;
    setSaving(true);
    try {
      const res = await window.electron.reconcilePayments(fiscalYear);
      showToast(
        'success',
        `氏名再照合完了：更新 ${res.updatedCount}件（学校自動登録 ${res.schoolsCreated}校 / 自動一致 ${res.autoMatchedCount}件）`,
      );
      await loadData();
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : '氏名再照合に失敗しました');
    } finally {
      setSaving(false);
    }
  }, [fiscalYear, loadData, saving, showToast]);

  const handleConfirmDelete = useCallback(async () => {
    if (!window.electron || !confirmDelete || saving) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    setSaving(true);
    try {
      if (target.mode === 'single') {
        const nextId = getNextSelectionId(target.item.id);
        await window.electron.deletePayment({ paymentId: target.item.id });
        showToast('info', `伝票 #${target.item.id} を削除しました`);
        await loadData(nextId);
      } else {
        const { deletedCount } = await window.electron.bulkDeletePayments({ paymentIds: target.ids });
        showToast('info', `未承認データ ${deletedCount}件 を削除しました`);
        await loadData();
      }
    } catch (e: unknown) {
      showToast('error', e instanceof Error ? e.message : '削除に失敗しました');
    } finally {
      setSaving(false);
    }
  }, [confirmDelete, getNextSelectionId, loadData, saving, showToast]);

  // キーボードショートカット: ↑/↓ で行移動、Ctrl+Enter（または非入力時 Enter）で承認→次行
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmDelete) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setConfirmDelete(null);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleApprove();
        return;
      }
      if (!isInput && e.key === 'Enter' && selectedItem) {
        e.preventDefault();
        handleApprove();
        return;
      }
      if ((!isInput || e.altKey) && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        if (items.length === 0) return;
        e.preventDefault();
        const curIdx = items.findIndex((i) => i.id === selectedId);
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx =
          curIdx === -1 ? 0 : Math.min(items.length - 1, Math.max(0, curIdx + delta));
        setSelectedId(items[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDelete, handleApprove, items, selectedId, selectedItem]);

  // 差額プレビュー計算
  const selectedSchoolObj = schools.find((s) => s.id === editSchoolId);
  const matchedCandidateObj = studentCandidates.find((s) => s.id === editStudentId);
  const expectedAmountPreview =
    matchedCandidateObj?.expected_amount ??
    selectedItem?.expected_amount ??
    selectedSchoolObj?.default_amount ??
    null;
  const parsedEditPaid =
    editPaidAmount.trim() !== '' && Number.isFinite(Number(editPaidAmount))
      ? Number(editPaidAmount)
      : null;
  const diffPreview =
    expectedAmountPreview !== null && parsedEditPaid !== null
      ? parsedEditPaid - expectedAmountPreview
      : null;

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* 上部バー：PDFドロップ＆本日のサマリー */}
      <div className="bg-white border-b border-slate-200 px-4 py-3 shrink-0 flex flex-wrap items-center gap-4">
        <div
          {...getRootProps()}
          className={`flex-1 min-w-[260px] border-2 border-dashed rounded-lg px-4 py-2.5 flex items-center gap-3 cursor-pointer transition-colors ${
            isDragActive
              ? 'border-blue-500 bg-blue-50'
              : ingesting
                ? 'border-slate-300 bg-slate-50 cursor-wait'
                : 'border-slate-300 hover:border-blue-400 hover:bg-slate-50'
          }`}
        >
          <input {...getInputProps()} />
          <Upload className={`w-5 h-5 shrink-0 ${isDragActive ? 'text-blue-600' : 'text-slate-400'}`} />
          <div className="min-w-0 flex-1">
            {ingesting && progress ? (
              <div>
                <div className="text-xs font-semibold text-blue-700 truncate">
                  取込中{progress.totalFiles && progress.totalFiles > 1 ? ` [${progress.fileIndex}/${progress.totalFiles}]` : ''}:{' '}
                  {progress.fileName} ({progress.currentPage} / {progress.totalPages} ページ)
                </div>
                <div className="w-full h-1.5 bg-slate-200 rounded-full mt-1 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all"
                    style={{
                      width: `${Math.round((progress.currentPage / Math.max(1, progress.totalPages)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            ) : (
              <div>
                <div className="text-sm font-medium text-slate-700">
                  振込用紙PDFをドラッグ＆ドロップ（複数日分まとめ読込対応）
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 mt-0.5">
                  <span>振込用紙PDFをAI解析して自動氏名照合します</span>
                  {templates.length > 0 && (
                    <span
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1"
                    >
                      <span className="text-slate-400">| 用紙レイアウト:</span>
                      <select
                        value={selectedTemplateSchoolId}
                        onChange={(e) => setSelectedTemplateSchoolId(e.target.value)}
                        className="text-[11px] border border-slate-300 rounded px-1.5 py-0.5 bg-white text-slate-700"
                      >
                        <option value="AUTO">自動判定（標準＋登録済テンプレート）</option>
                        {templates.map((t) => {
                          const sc = schools.find((s) => s.id === t.school_id);
                          return (
                            <option key={t.id} value={String(t.school_id)}>
                              {sc ? `${sc.school_code} ${sc.name}` : `学校#${t.school_id}`} 専用
                            </option>
                          );
                        })}
                      </select>
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 本日の処理件数サマリー */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200">
            <div className="text-[11px] text-emerald-700 font-medium">本日・自動一致</div>
            <div className="text-lg font-bold text-emerald-800 tabular-nums leading-tight">
              {summary.todayAutoCount}
              <span className="text-xs font-normal ml-0.5">件</span>
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200">
            <div className="text-[11px] text-amber-700 font-medium">本日・要確認</div>
            <div className="text-lg font-bold text-amber-800 tabular-nums leading-tight">
              {summary.todayReviewCount}
              <span className="text-xs font-normal ml-0.5">件</span>
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200">
            <div className="text-[11px] text-sky-700 font-medium">本日・承認済</div>
            <div className="text-lg font-bold text-sky-800 tabular-nums leading-tight">
              {summary.todayApprovedCount}
              <span className="text-xs font-normal ml-0.5">件</span>
            </div>
          </div>
        </div>
      </div>

      {/* タブ＆フィルタバー */}
      <div className="bg-slate-50 border-b border-slate-200 px-4 py-2 shrink-0 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('NEEDS_REVIEW')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              activeTab === 'NEEDS_REVIEW'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            要確認
            <span className="px-1.5 py-0.2 rounded-full bg-black/15 text-[11px] tabular-nums">
              {summary.totalReviewCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('AUTO_MATCH')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              activeTab === 'AUTO_MATCH'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            自動一致・未承認
            <span className="px-1.5 py-0.2 rounded-full bg-black/15 text-[11px] tabular-nums">
              {summary.totalAutoCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('APPROVED')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors ${
              activeTab === 'APPROVED'
                ? 'bg-sky-600 text-white shadow-sm'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <CheckCheck className="w-3.5 h-3.5" />
            承認済
            <span className="px-1.5 py-0.2 rounded-full bg-black/15 text-[11px] tabular-nums">
              {summary.totalApprovedCount}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={schoolFilter}
            onChange={(e) => setSchoolFilter(e.target.value)}
            className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white text-slate-700"
          >
            <option value="ALL">すべての学校</option>
            <option value="UNASSIGNED">学校不明のみ</option>
            {schools.map((sc) => (
              <option key={sc.id} value={String(sc.id)}>
                {sc.school_code} {sc.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleReconcile}
            disabled={saving || loading}
            className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-50 text-xs font-medium"
            title="未承認伝票の学校自動登録・名簿との氏名再照合を実行"
          >
            氏名再照合
          </button>

          <button
            type="button"
            onClick={() => loadData()}
            className="p-1.5 rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
            title="再読み込み"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {activeTab !== 'APPROVED' && items.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const targetIds = items
                  .filter((i) => i.status !== 'APPROVED')
                  .map((i) => i.id);
                if (targetIds.length === 0) return;
                const tabLabel = activeTab === 'NEEDS_REVIEW' ? '要確認' : '自動一致・未承認';
                setConfirmDelete({
                  mode: 'bulk',
                  ids: targetIds,
                  label: `表示中の「${tabLabel}」データ ${targetIds.length}件`,
                });
              }}
              disabled={saving}
              className="px-2.5 py-1.5 rounded-md border border-rose-300 bg-white text-rose-700 hover:bg-rose-50 disabled:opacity-50 text-xs font-semibold flex items-center gap-1"
              title="表示中の未承認OCRデータをすべて削除"
            >
              <Trash2 className="w-3.5 h-3.5" />
              一括削除 ({items.length}件)
            </button>
          )}

          {activeTab === 'AUTO_MATCH' && items.length > 0 && (
            <button
              type="button"
              onClick={handleBulkApprove}
              disabled={saving}
              className="px-3 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5 shadow-sm"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              一括承認 ({items.length}件)
            </button>
          )}
        </div>
      </div>

      {/* トースト */}
      {toast && (
        <div
          className={`px-4 py-2 text-xs font-medium flex items-center justify-between gap-2 shrink-0 ${
            toast.type === 'success'
              ? 'bg-emerald-600 text-white'
              : toast.type === 'error'
                ? 'bg-rose-600 text-white'
                : 'bg-slate-700 text-white'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate" title={toast.message}>{toast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="px-2 py-0.5 rounded hover:bg-white/20 shrink-0"
          >
            閉じる
          </button>
        </div>
      )}

      {/* メイン2ペイン（左65%：突合リスト / 右35%：PDFプレビュー＆修正パネル） */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* 左ペイン 65% */}
        <div className="w-[65%] border-r border-slate-200 overflow-y-auto bg-white">
          {items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-400 text-sm p-8">
              <CheckCircle2 className="w-10 h-10 mb-2 text-slate-300" />
              <p>該当する伝票はありません</p>
              <p className="text-xs mt-1">上のエリアに振込用紙PDFをドロップすると取り込みを開始します</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {items.map((item) => {
                const isSelected = item.id === selectedId;
                const nameImg = appDataUrl(item.crop_name_path);
                const amtImg = appDataUrl(item.crop_amount_path);
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      if (el) rowRefs.current.set(item.id, el);
                      else rowRefs.current.delete(item.id);
                    }}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left px-3 py-2.5 flex items-start gap-3 transition-colors ${
                      isSelected ? 'bg-blue-50/90 ring-2 ring-inset ring-blue-500' : 'hover:bg-slate-50'
                    }`}
                  >
                    {/* ステータス・ID */}
                    <div className="w-24 shrink-0 space-y-1">
                      <div className="flex items-center gap-1">
                        {statusBadge(item)}
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        #{item.id} {item.pdf_page_no ? `p.${item.pdf_page_no}` : ''}
                      </div>
                      {item.review_reason && (
                        <div className="text-[11px] text-rose-600 leading-snug break-words">
                          {item.review_reason}
                        </div>
                      )}
                    </div>

                    {/* 氏名クロップ＋紐づけ候補 */}
                    <div className="flex-1 min-w-0 flex gap-2.5">
                      <div className="w-40 h-20 shrink-0 bg-slate-100 border border-slate-200 rounded overflow-hidden flex items-center justify-center">
                        {nameImg ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={nameImg} alt="氏名クロップ" className="w-full h-full object-contain" />
                        ) : (
                          <span className="text-[10px] text-slate-400">画像なし</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-xs font-semibold text-slate-800 truncate">
                          {item.school_name ?? (
                            <span className="text-rose-600">学校未特定 ({item.ocr_school_name || '不明'})</span>
                          )}
                        </div>
                        <div className="text-sm font-bold text-slate-900 truncate">
                          {item.student_name ? (
                            <>
                              <span className="text-xs font-medium text-slate-500 mr-1.5">
                                {item.student_class_name}組 {item.student_attendance_no}番
                              </span>
                              {item.student_name}
                            </>
                          ) : item.ocr_name ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                                暫定
                              </span>
                              {item.ocr_class_text && (
                                <span className="text-xs font-medium text-slate-500">
                                  {item.ocr_class_text}
                                </span>
                              )}
                              <span className="text-slate-900">{item.ocr_name}</span>
                            </span>
                          ) : (
                            <span className="text-rose-600 text-xs">生徒未紐づけ</span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          OCR: {item.ocr_class_text || '-'} / {item.ocr_name || '(読取なし)'}
                        </div>
                      </div>
                    </div>

                    {/* 金額クロップ＋金額・振込日 */}
                    <div className="w-56 shrink-0 flex gap-2 items-start">
                      <div className="w-24 h-20 shrink-0 bg-slate-100 border border-slate-200 rounded overflow-hidden flex items-center justify-center">
                        {amtImg ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={amtImg} alt="金額クロップ" className="w-full h-full object-contain" />
                        ) : (
                          <span className="text-[10px] text-slate-400">画像なし</span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1 text-right space-y-0.5">
                        <div className="text-sm font-bold text-slate-900 tabular-nums">
                          {item.paid_amount !== null
                            ? `¥${item.paid_amount.toLocaleString('ja-JP')}`
                            : '金額不明'}
                        </div>
                        {item.expected_amount !== null && item.paid_amount !== null && item.paid_amount !== item.expected_amount && (
                          <div className="text-[11px] font-semibold text-orange-600 tabular-nums">
                            差額 {(item.paid_amount - item.expected_amount) > 0 ? '+' : ''}
                            {(item.paid_amount - item.expected_amount).toLocaleString('ja-JP')}円
                          </div>
                        )}
                        <div className="text-[11px] text-slate-600 tabular-nums">
                          {item.payment_date ?? (
                            <span className="text-amber-600">日付不明</span>
                          )}
                        </div>
                        {item.ocr_payment_date && item.ocr_payment_date !== item.payment_date && (
                          <div className="text-[10px] text-slate-400 truncate">
                            印字: {item.ocr_payment_date}
                          </div>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 右ペイン 35%：上段 元PDFプレビュー / 下段 詳細・修正パネル */}
        <div className="w-[35%] flex flex-col bg-slate-50 overflow-hidden">
          {/* 上段：PDFプレビュー (48%) */}
          <div className="h-[46%] p-2.5 pb-1.5 shrink-0">
            <PdfPreviewPane
              pdfPath={selectedItem?.pdf_path ?? null}
              pageNo={selectedItem?.pdf_page_no ?? null}
            />
          </div>

          {/* 下段：詳細＆修正フォーム (54%) */}
          <div className="flex-1 overflow-y-auto px-3 py-2 space-y-2.5 text-xs">
            {!selectedItem ? (
              <div className="h-full flex items-center justify-center text-slate-400">
                左のリストから伝票を選択してください
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <span className="font-bold text-slate-700">伝票 #{selectedItem.id} の確認・修正</span>
                  <span className="text-[11px] text-slate-500">↑↓移動 / Ctrl+Enter承認</span>
                </div>

                {/* 学校選択 */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">学校</label>
                  <select
                    value={editSchoolId ?? ''}
                    onChange={(e) => {
                      const val = e.target.value ? Number(e.target.value) : null;
                      setEditSchoolId(val);
                      setEditStudentId(null);
                      setEditStudentLabel('');
                      setStudentQuery('');
                    }}
                    className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 bg-white text-slate-800"
                  >
                    <option value="">-- 学校を選択 --</option>
                    {schools.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.school_code} {sc.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 生徒あいまい検索 */}
                <div className="relative">
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    生徒（あいまい検索）
                  </label>
                  {editStudentLabel && (
                    <div className="mb-1 px-2.5 py-1 rounded bg-blue-50 border border-blue-200 text-blue-900 font-semibold flex items-center justify-between">
                      <span>選択中: {editStudentLabel}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditStudentId(null);
                          setEditStudentLabel('');
                        }}
                        className="text-[11px] text-blue-600 hover:underline"
                      >
                        解除
                      </button>
                    </div>
                  )}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={studentQuery}
                      onFocus={() => setShowStudentDropdown(true)}
                      onBlur={() => setTimeout(() => setShowStudentDropdown(false), 180)}
                      onChange={(e) => {
                        setStudentQuery(e.target.value);
                        setShowStudentDropdown(true);
                      }}
                      disabled={editSchoolId === null}
                      placeholder={
                        editSchoolId === null
                          ? '先に学校を選択してください'
                          : '氏名・ふりがな・クラス-番号で検索...'
                      }
                      className="w-full border border-slate-300 rounded-md pl-8 pr-2.5 py-1.5 bg-white disabled:bg-slate-100"
                    />
                  </div>
                  {showStudentDropdown && studentCandidates.length > 0 && (
                    <div className="absolute z-20 mt-1 w-full max-h-44 overflow-y-auto bg-white border border-slate-300 rounded-md shadow-lg divide-y divide-slate-100">
                      {studentCandidates.map((st) => (
                        <button
                          key={st.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setEditStudentId(st.id);
                            setEditStudentLabel(`${st.class_name}組 ${st.attendance_no}番 ${st.name}`);
                            setStudentQuery('');
                            setShowStudentDropdown(false);
                          }}
                          className="w-full text-left px-2.5 py-1.5 hover:bg-blue-50 flex items-center justify-between"
                        >
                          <span className="font-medium text-slate-800">
                            {st.class_name}組 {st.attendance_no}番 {st.name}
                          </span>
                          {st.kana && <span className="text-[10px] text-slate-400">{st.kana}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* 確定金額・振込日 */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      確定金額（円）
                    </label>
                    <input
                      type="number"
                      value={editPaidAmount}
                      onChange={(e) => setEditPaidAmount(e.target.value)}
                      className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 bg-white tabular-nums"
                    />
                    {expectedAmountPreview !== null && (
                      <div className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                        予定 ¥{expectedAmountPreview.toLocaleString('ja-JP')}
                        {diffPreview !== null && diffPreview !== 0 && (
                          <span className="text-orange-600 font-semibold ml-1">
                            ({diffPreview > 0 ? '+' : ''}
                            {diffPreview.toLocaleString('ja-JP')}円)
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                      振込日
                    </label>
                    <input
                      type="date"
                      value={editPaymentDate}
                      onChange={(e) => setEditPaymentDate(e.target.value)}
                      className="w-full border border-slate-300 rounded-md px-2 py-1.5 bg-white tabular-nums"
                    />
                    {selectedItem.ocr_payment_date && (
                      <div className="text-[10px] text-slate-500 mt-0.5 truncate">
                        OCR: {selectedItem.ocr_payment_date}
                      </div>
                    )}
                  </div>
                </div>

                {/* 備考 */}
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">備考</label>
                  <input
                    type="text"
                    value={editMemo}
                    onChange={(e) => setEditMemo(e.target.value)}
                    placeholder="保護者名義、分割振込など"
                    className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 bg-white"
                  />
                </div>

                {/* アクションボタン */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {selectedItem.status !== 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete({ mode: 'single', item: selectedItem })}
                      disabled={saving}
                      className="px-2.5 py-2 rounded-md border border-rose-300 bg-white text-rose-700 hover:bg-rose-50 disabled:opacity-50 flex items-center gap-1 whitespace-nowrap"
                      title="この未承認OCRデータを完全に削除する"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      削除
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleIgnore}
                    disabled={saving}
                    className="px-2.5 py-2 rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-50 flex items-center gap-1 whitespace-nowrap"
                    title="対象外（無視）にする"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    無視
                  </button>
                  <button
                    type="button"
                    onClick={handleHold}
                    disabled={saving}
                    className="px-3 py-2 rounded-md border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-50 font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    <PauseCircle className="w-3.5 h-3.5" />
                    保留
                  </button>
                  <button
                    type="button"
                    onClick={handleApprove}
                    disabled={saving}
                    className="flex-1 min-w-[130px] py-2 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 font-bold flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    承認 (Ctrl+Enter)
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* OCRデータ削除確認モーダル */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => !saving && setConfirmDelete(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl border border-slate-200 max-w-md w-full p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-full bg-rose-100 text-rose-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1 min-w-0">
                <h3 className="text-sm font-bold text-slate-900">OCRデータの削除</h3>
                <p className="text-xs font-semibold text-slate-800 break-words">
                  {confirmDelete.mode === 'single'
                    ? `伝票 #${confirmDelete.item.id}${confirmDelete.item.student_name || confirmDelete.item.ocr_name ? `（${confirmDelete.item.student_name ?? confirmDelete.item.ocr_name}）` : ''} を削除しますか？`
                    : `${confirmDelete.label} を削除しますか？`}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  OCRデータおよび切り抜き画像が完全に削除され、元に戻せません。承認済みデータは削除されません。
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                disabled={saving}
                className="px-3.5 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={saving}
                className="px-4 py-1.5 rounded-md bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50 text-xs font-bold shadow-sm"
              >
                削除する
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
