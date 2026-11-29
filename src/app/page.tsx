'use client';

import { useCallback, useEffect, useState } from 'react';
import { ClipboardCheck, School, Settings, FileSpreadsheet } from 'lucide-react';
import type { AppConfig, ReviewSummary } from '@/shared/types';
import { fiscalYearOf, todayYmd } from '@/shared/dateParse';
import { ReviewScreen } from '@/components/review/ReviewScreen';
import { LedgerScreen } from '@/components/ledger/LedgerScreen';
import { SettingsScreen } from '@/components/settings/SettingsScreen';

type ScreenId = 'review' | 'ledger' | 'settings';

const INITIAL_CONFIG: AppConfig = {
  modelName: 'gemini-2.5-flash',
  dataDir: '',
  fiscalYear: fiscalYearOf(todayYmd()),
  excelExtraColumns: [],
};

export default function Home() {
  const [screen, setScreen] = useState<ScreenId>('review');
  const [config, setConfig] = useState<AppConfig>(INITIAL_CONFIG);
  const [resolvedDataDir, setResolvedDataDir] = useState<string>('');
  const [hasServiceKey, setHasServiceKey] = useState<boolean>(true);
  const [reviewBadgeCount, setReviewBadgeCount] = useState<number>(0);
  const [pendingOpenFiles, setPendingOpenFiles] = useState<
    { name: string; content: Uint8Array }[]
  >([]);

  const loadConfig = useCallback(async () => {
    if (!window.electron) return;
    const res = await window.electron.getConfig();
    setConfig(res.config);
    setResolvedDataDir(res.resolvedDataDir);
    setHasServiceKey(res.hasServiceKey);
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    const cleanups: (() => void)[] = [];
    if (window.electron?.onOpenFiles) {
      cleanups.push(
        window.electron.onOpenFiles((files) => {
          setScreen('review');
          setPendingOpenFiles(files);
        }),
      );
    }
    if (window.electron?.onOpenFile) {
      cleanups.push(
        window.electron.onOpenFile((fileData) => {
          setScreen('review');
          setPendingOpenFiles([fileData]);
        }),
      );
    }
    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, []);

  const handleSummaryChange = useCallback((summary: ReviewSummary) => {
    setReviewBadgeCount(summary.totalReviewCount);
  }, []);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-100 text-slate-900">
      {/* 左サイドバー */}
      <aside className="w-56 bg-slate-900 text-slate-100 flex flex-col shrink-0">
        <div className="px-4 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-emerald-400 shrink-0" />
            <span className="font-bold text-sm tracking-tight">振込OCR Ver2.0</span>
          </div>
          <div className="mt-2 inline-flex items-center px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium">
            作業年度：{config.fiscalYear}年度
          </div>
        </div>

        <nav className="flex-1 p-2.5 space-y-1">
          <button
            type="button"
            onClick={() => setScreen('review')}
            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors ${
              screen === 'review'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <span className="flex items-center gap-2.5">
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              日次取込・検品
            </span>
            {reviewBadgeCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-slate-950 tabular-nums">
                {reviewBadgeCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setScreen('ledger')}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors ${
              screen === 'ledger'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <School className="w-4 h-4 shrink-0" />
            学校別・入金台帳
          </button>

          <button
            type="button"
            onClick={() => setScreen('settings')}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors ${
              screen === 'settings'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            名簿・設定
          </button>
        </nav>

        <div className="p-3 border-t border-slate-800 text-[11px] text-slate-400 space-y-1">
          <div className="truncate" title={config.modelName}>
            AI: {config.modelName}
          </div>
          <div>
            キー:{' '}
            {hasServiceKey ? (
              <span className="text-emerald-400">設定済</span>
            ) : (
              <span className="text-rose-400 font-semibold">未設定</span>
            )}
          </div>
        </div>
      </aside>

      {/* メインエリア */}
      <main className="flex-1 min-w-0 h-full overflow-hidden">
        {screen === 'review' && (
          <ReviewScreen
            fiscalYear={config.fiscalYear}
            pendingOpenFiles={pendingOpenFiles}
            onConsumeOpenFiles={() => setPendingOpenFiles([])}
            onSummaryChange={handleSummaryChange}
          />
        )}
        {screen === 'ledger' && <LedgerScreen fiscalYear={config.fiscalYear} />}
        {screen === 'settings' && (
          <SettingsScreen
            config={config}
            resolvedDataDir={resolvedDataDir}
            hasServiceKey={hasServiceKey}
            onConfigUpdated={loadConfig}
          />
        )}
      </main>
    </div>
  );
}
