'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  FolderOpen,
  HardDriveDownload,
  KeyRound,
  Save,
  CheckCircle2,
  AlertCircle,
  Upload,
  RotateCcw,
  LayoutTemplate,
} from 'lucide-react';
import type { AppConfig, BackupMeta, ExcelExtraColumn, School } from '@/shared/types';
import type { SchoolTemplateRecord } from '@/shared/template';
import type { RosterImportResult } from '@/types/global';
import { TemplateEditorModal } from './TemplateEditorModal';

interface SettingsScreenProps {
  config: AppConfig;
  resolvedDataDir: string;
  hasServiceKey: boolean;
  onConfigUpdated: () => Promise<void>;
}

const EXTRA_COLUMN_OPTIONS: { id: ExcelExtraColumn; label: string }[] = [
  { id: 'kana', label: 'ふりがな' },
  { id: 'class_name', label: 'クラス名' },
  { id: 'payment_count', label: '入金回数' },
  { id: 'student_memo', label: '生徒備考' },
  { id: 'ocr_name', label: 'OCR読取氏名' },
  { id: 'ocr_billed_amount', label: 'OCR請求額' },
];

export function SettingsScreen({
  config,
  resolvedDataDir,
  hasServiceKey,
  onConfigUpdated,
}: SettingsScreenProps) {
  const [fiscalYear, setFiscalYear] = useState(config.fiscalYear);
  const [modelName, setModelName] = useState(config.modelName);
  const [extraColumns, setExtraColumns] = useState<ExcelExtraColumn[]>(config.excelExtraColumns);

  const [schools, setSchools] = useState<School[]>([]);
  const [schoolDrafts, setSchoolDrafts] = useState<
    Record<number, { name: string; short_names: string; default_amount: string }>
  >({});

  const [importDefaultAmount, setImportDefaultAmount] = useState<string>('');
  const [importing, setImporting] = useState(false);
  const [importResults, setImportResults] = useState<RosterImportResult[]>([]);
  const [importErrors, setImportErrors] = useState<string[]>([]);

  const [backups, setBackups] = useState<BackupMeta[]>([]);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [templates, setTemplates] = useState<SchoolTemplateRecord[]>([]);
  const [editingTemplateSchool, setEditingTemplateSchool] = useState<School | null>(null);

  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showMsg = (type: 'success' | 'error', text: string) => {
    setMessage({ type, text });
    setTimeout(() => setMessage(null), 4000);
  };

  useEffect(() => {
    setFiscalYear(config.fiscalYear);
    setModelName(config.modelName);
    setExtraColumns(config.excelExtraColumns);
  }, [config]);

  const loadSchools = useCallback(async () => {
    if (!window.electron) return;
    const [list, tplList] = await Promise.all([
      window.electron.listSchools(),
      window.electron.listSchoolTemplates(),
    ]);
    setSchools(list);
    setTemplates(tplList);
    const drafts: Record<number, { name: string; short_names: string; default_amount: string }> = {};
    for (const s of list) {
      drafts[s.id] = {
        name: s.name,
        short_names: s.short_names,
        default_amount: s.default_amount !== null ? String(s.default_amount) : '',
      };
    }
    setSchoolDrafts(drafts);
  }, []);

  const loadBackups = useCallback(async () => {
    if (!window.electron) return;
    const list = await window.electron.listBackups();
    setBackups(list);
  }, []);

  useEffect(() => {
    loadSchools();
    loadBackups();
  }, [loadSchools, loadBackups]);

  const handleImportRoster = async () => {
    if (!window.electron || importing) return;
    setImporting(true);
    try {
      const defAmt =
        importDefaultAmount.trim() !== '' && Number.isFinite(Number(importDefaultAmount))
          ? Number(importDefaultAmount)
          : null;
      const res = await window.electron.importRosterFiles({
        fiscalYear,
        defaultAmount: defAmt,
      });
      if (res.canceled) return;
      setImportResults(res.results);
      setImportErrors(res.errors);
      await loadSchools();
      if (res.errors.length === 0) {
        showMsg('success', `${res.results.length}校の名簿をインポートしました`);
      } else {
        showMsg('error', `一部エラーあり（成功 ${res.results.length}件 / エラー ${res.errors.length}件）`);
      }
    } finally {
      setImporting(false);
    }
  };

  const handleSaveSchool = async (schoolId: number) => {
    if (!window.electron) return;
    const d = schoolDrafts[schoolId];
    if (!d) return;
    const amt = d.default_amount.trim() === '' ? null : Number(d.default_amount);
    if (amt !== null && !Number.isFinite(amt)) {
      showMsg('error', '既定金額は数値で入力してください');
      return;
    }
    await window.electron.updateSchool({
      id: schoolId,
      patch: {
        name: d.name.trim(),
        short_names: d.short_names.trim(),
        default_amount: amt,
      },
    });
    await loadSchools();
    showMsg('success', '学校マスタを保存しました');
  };

  const handleSaveGeneral = async () => {
    if (!window.electron) return;
    await window.electron.updateConfig({
      fiscalYear,
      modelName: modelName.trim() || config.modelName,
      excelExtraColumns: extraColumns,
    });
    await onConfigUpdated();
    showMsg('success', '設定を保存しました');
  };

  const handleSelectDataDir = async () => {
    if (!window.electron) return;
    const res = await window.electron.selectDataDir();
    if (!res.canceled) {
      await onConfigUpdated();
      await loadSchools();
      await loadBackups();
      showMsg('success', `データフォルダを変更しました: ${res.resolvedDataDir}`);
    }
  };

  const handleCreateBackup = async () => {
    if (!window.electron || backingUp) return;
    setBackingUp(true);
    try {
      const meta = await window.electron.createBackup();
      await loadBackups();
      showMsg(
        'success',
        `バックアップを作成しました（${meta.name}: 画像${meta.imageFileCount}件 / PDF${meta.pdfFileCount}件）`,
      );
    } catch (e: unknown) {
      showMsg('error', e instanceof Error ? e.message : 'バックアップに失敗しました');
    } finally {
      setBackingUp(false);
    }
  };

  const handleRestoreBackup = async (backupDir?: string, label?: string) => {
    if (!window.electron || restoring) return;
    const targetLabel = label ? `「${label}」` : '選択したバックアップフォルダ';
    if (!window.confirm(`${targetLabel}からデータを復元しますか？\n現在のデータベースと画像・PDFフォルダは上書きされます。`)) {
      return;
    }
    setRestoring(true);
    try {
      const res = await window.electron.restoreBackup(backupDir ? { backupDir } : undefined);
      if (res.canceled) return;
      await onConfigUpdated();
      await loadSchools();
      await loadBackups();
      showMsg('success', 'バックアップからデータを復元しました');
    } catch (e: unknown) {
      showMsg('error', e instanceof Error ? e.message : '復元に失敗しました');
    } finally {
      setRestoring(false);
    }
  };

  const handleUploadServiceKey = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !window.electron) return;
    const text = await file.text();
    const res = await window.electron.saveServiceKey(text);
    if (res.success) {
      await onConfigUpdated();
      showMsg('success', 'service-account.json を保存しました');
    } else {
      showMsg('error', res.error ?? '保存に失敗しました');
    }
    e.target.value = '';
  };

  const toggleExtraCol = (id: ExcelExtraColumn) => {
    setExtraColumns((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 p-5 space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-slate-900">名簿・設定</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            名簿Excelの一括インポート、学校マスタ編集、年度・AI・出力設定を行います
          </p>
        </div>
        {message && (
          <div
            className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 ${
              message.type === 'success'
                ? 'bg-emerald-100 text-emerald-800'
                : 'bg-rose-100 text-rose-800'
            }`}
          >
            {message.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : (
              <AlertCircle className="w-4 h-4" />
            )}
            {message.text}
          </div>
        )}
      </div>

      {/* 1. 名簿Excel一括インポート */}
      <section className="bg-white rounded-lg border border-slate-200 p-4 space-y-3">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
          <h3 className="text-sm font-bold text-slate-800">名簿Excelの一括インポート</h3>
        </div>
        <p className="text-xs text-slate-500">
          学校ごとの名簿Excel（例: <code>草花小.xlsx</code>）を複数選択して取り込めます。学校未登録の場合はファイル名から自動登録され、正規化氏名（<code>norm_name</code>）を自動生成します。
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              取込対象年度
            </label>
            <input
              type="number"
              value={fiscalYear}
              onChange={(e) => setFiscalYear(Number(e.target.value))}
              className="w-28 text-xs border border-slate-300 rounded-md px-2.5 py-1.5 tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              既定の振込予定額（任意・円）
            </label>
            <input
              type="number"
              value={importDefaultAmount}
              onChange={(e) => setImportDefaultAmount(e.target.value)}
              placeholder="例: 12000"
              className="w-36 text-xs border border-slate-300 rounded-md px-2.5 py-1.5 tabular-nums"
            />
          </div>
          <button
            type="button"
            onClick={handleImportRoster}
            disabled={importing}
            className="px-4 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 text-xs font-semibold flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            {importing ? 'インポート中...' : 'Excelファイルを選択して取込'}
          </button>
        </div>

        {importResults.length > 0 && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-md p-3 text-xs space-y-1">
            {importResults.map((r, i) => (
              <div key={i} className="text-emerald-900">
                <span className="font-bold">
                  [{r.schoolCode}] {r.schoolName}
                </span>
                ：新規 {r.inserted}名 / 更新 {r.updated}名（
                {r.classes.map((c) => `${c.class_label}:${c.count}名`).join(', ')}）
              </div>
            ))}
          </div>
        )}
        {importErrors.length > 0 && (
          <div className="bg-rose-50 border border-rose-200 rounded-md p-3 text-xs text-rose-800 space-y-1">
            {importErrors.map((err, i) => (
              <div key={i}>{err}</div>
            ))}
          </div>
        )}
      </section>

      {/* 2. 学校マスタ（略称・既定金額） */}
      <section className="bg-white rounded-lg border border-slate-200 p-4 space-y-3">
        <h3 className="text-sm font-bold text-slate-800">
          学校マスタ設定（OCR略称・既定金額）— {schools.length}校
        </h3>
        {schools.length === 0 ? (
          <p className="text-xs text-slate-400">まだ学校が登録されていません。</p>
        ) : (
          <div className="max-h-64 overflow-y-auto border border-slate-200 rounded-md">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-slate-100 sticky top-0 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-2.5 text-left w-20">コード</th>
                  <th className="py-2 px-2.5 text-left">学校名</th>
                  <th className="py-2 px-2.5 text-left">OCR略称（カンマ区切り）</th>
                  <th className="py-2 px-2.5 text-right w-28">既定金額（円）</th>
                  <th className="py-2 px-2.5 text-center w-28">用紙レイアウト</th>
                  <th className="py-2 px-2.5 text-center w-20">保存</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {schools.map((sc) => {
                  const d = schoolDrafts[sc.id] ?? {
                    name: sc.name,
                    short_names: sc.short_names,
                    default_amount: sc.default_amount !== null ? String(sc.default_amount) : '',
                  };
                  const hasTpl = templates.some((t) => t.school_id === sc.id);
                  return (
                    <tr key={sc.id}>
                      <td className="py-1.5 px-2.5 font-mono text-slate-500">{sc.school_code}</td>
                      <td className="py-1.5 px-2.5">
                        <input
                          type="text"
                          value={d.name}
                          onChange={(e) =>
                            setSchoolDrafts((p) => ({ ...p, [sc.id]: { ...d, name: e.target.value } }))
                          }
                          className="w-full border border-slate-200 rounded px-2 py-1"
                        />
                      </td>
                      <td className="py-1.5 px-2.5">
                        <input
                          type="text"
                          value={d.short_names}
                          placeholder="例: 草花小,草花"
                          onChange={(e) =>
                            setSchoolDrafts((p) => ({
                              ...p,
                              [sc.id]: { ...d, short_names: e.target.value },
                            }))
                          }
                          className="w-full border border-slate-200 rounded px-2 py-1"
                        />
                      </td>
                      <td className="py-1.5 px-2.5">
                        <input
                          type="number"
                          value={d.default_amount}
                          onChange={(e) =>
                            setSchoolDrafts((p) => ({
                              ...p,
                              [sc.id]: { ...d, default_amount: e.target.value },
                            }))
                          }
                          className="w-full border border-slate-200 rounded px-2 py-1 text-right tabular-nums"
                        />
                      </td>
                      <td className="py-1.5 px-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => setEditingTemplateSchool(sc)}
                          className={`px-2 py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 ${
                            hasTpl
                              ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <LayoutTemplate className="w-3 h-3" />
                          {hasTpl ? '設定済' : '用紙設定'}
                        </button>
                      </td>
                      <td className="py-1.5 px-2.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleSaveSchool(sc.id)}
                          className="px-2.5 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 font-semibold"
                        >
                          保存
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 3. 年度・AI・Excel追加列設定 */}
      <section className="bg-white rounded-lg border border-slate-200 p-4 space-y-4">
        <h3 className="text-sm font-bold text-slate-800">基本設定（年度・Vertex AI・Excel出力列）</h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              作業中の年度（4月始まり）
            </label>
            <input
              type="number"
              value={fiscalYear}
              onChange={(e) => setFiscalYear(Number(e.target.value))}
              className="w-36 border border-slate-300 rounded-md px-2.5 py-1.5 tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Vertex AI モデル名
            </label>
            <input
              type="text"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              placeholder="gemini-2.5-flash"
              className="w-full border border-slate-300 rounded-md px-2.5 py-1.5 font-mono"
            />
          </div>
        </div>

        {/* Excel追加列 */}
        <div>
          <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
            シンプルExcelに追加出力する列（基本8列に加えて出力）
          </div>
          <div className="flex flex-wrap gap-3 text-xs">
            {EXTRA_COLUMN_OPTIONS.map((opt) => (
              <label key={opt.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={extraColumns.includes(opt.id)}
                  onChange={() => toggleExtraCol(opt.id)}
                  className="rounded"
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
          <div className="flex items-center gap-2 text-xs">
            <KeyRound className="w-4 h-4 text-slate-500" />
            <span>
              認証キー（service-account.json）：
              {hasServiceKey ? (
                <span className="text-emerald-700 font-semibold">登録済</span>
              ) : (
                <span className="text-rose-600 font-semibold">未登録</span>
              )}
            </span>
            <label className="ml-2 px-2.5 py-1 rounded border border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer font-medium">
              キーファイルを登録
              <input type="file" accept=".json" onChange={handleUploadServiceKey} className="hidden" />
            </label>
          </div>

          <button
            type="button"
            onClick={handleSaveGeneral}
            className="px-4 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 text-xs font-semibold flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            設定を保存
          </button>
        </div>
      </section>

      {/* 4. データフォルダ・バックアップ */}
      <section className="bg-white rounded-lg border border-slate-200 p-4 space-y-3">
        <h3 className="text-sm font-bold text-slate-800">データ管理・バックアップ</h3>
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-slate-600">現在のデータ保存先（DB・PDF・画像）</div>
            <div className="font-mono text-slate-800 bg-slate-100 px-2.5 py-1.5 rounded mt-1 truncate">
              {resolvedDataDir || '(未取得)'}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSelectDataDir}
              className="px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-100 font-medium flex items-center gap-1.5"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              保存先を変更
            </button>
            <button
              type="button"
              onClick={() => handleRestoreBackup()}
              disabled={restoring}
              className="px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 font-medium flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              フォルダを指定して復元
            </button>
            <button
              type="button"
              onClick={handleCreateBackup}
              disabled={backingUp}
              className="px-3 py-2 rounded-md bg-slate-800 text-white hover:bg-slate-700 disabled:opacity-50 font-semibold flex items-center gap-1.5"
            >
              <HardDriveDownload className="w-3.5 h-3.5" />
              {backingUp ? 'バックアップ中...' : 'ワンクリックバックアップ'}
            </button>
          </div>
        </div>

        {/* バックアップ履歴一覧 */}
        <div className="pt-2 border-t border-slate-100">
          <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
            バックアップ履歴（{backups.length}件）
          </div>
          {backups.length === 0 ? (
            <p className="text-xs text-slate-400">バックアップはまだ作成されていません。</p>
          ) : (
            <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-200 text-xs">
              {backups.map((b) => (
                <div key={b.name} className="px-3 py-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 font-mono truncate">{b.name}</div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {new Date(b.createdAt).toLocaleString('ja-JP')} ・ DB {(b.dbBytes / 1024).toFixed(1)} KB ・ 画像{' '}
                      {b.imageFileCount}件 ・ PDF {b.pdfFileCount}件
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => window.electron?.showInFolder(b.backupDir)}
                      className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 text-slate-700"
                    >
                      フォルダを開く
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRestoreBackup(b.backupDir, b.name)}
                      disabled={restoring}
                      className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold disabled:opacity-50"
                    >
                      復元
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {editingTemplateSchool && (
        <TemplateEditorModal
          school={editingTemplateSchool}
          existing={templates.find((t) => t.school_id === editingTemplateSchool.id) ?? null}
          onClose={() => setEditingTemplateSchool(null)}
          onSaved={loadSchools}
        />
      )}
    </div>
  );
}
