import { contextBridge, ipcRenderer } from 'electron';
import type { AppConfig, IngestPageInput, PaymentStatus } from '../src/shared/types';

contextBridge.exposeInMainWorld('electron', {
  // Ver1 互換
  analyzeImage: (image: string) => ipcRenderer.invoke('analyze-image', image),
  onOpenFile: (callback: (fileData: { name: string; content: Uint8Array }) => void) =>
    ipcRenderer.on('open-file', (_event, value) => callback(value)),
  saveServiceKey: (jsonText: string) => ipcRenderer.invoke('save-service-key', jsonText),
  checkServiceKey: () => ipcRenderer.invoke('check-service-key'),
  getModelName: () => ipcRenderer.invoke('get-model-name'),
  saveModelName: (modelName: string) => ipcRenderer.invoke('save-model-name', modelName),

  // Ver2.0 設定
  getConfig: () => ipcRenderer.invoke('config:get'),
  updateConfig: (patch: Partial<AppConfig>) => ipcRenderer.invoke('config:update', patch),
  selectDataDir: () => ipcRenderer.invoke('config:select-data-dir'),

  // Ver2.0 取込パイプライン
  savePdf: (payload: { fileName: string; bytes: Uint8Array; fiscalYear?: number }) =>
    ipcRenderer.invoke('ingest:save-pdf', payload),
  ingestPage: (input: IngestPageInput) => ipcRenderer.invoke('ingest:page', input),

  // Ver2.0 基本参照・名簿インポート
  listSchools: () => ipcRenderer.invoke('schools:list'),
  listPayments: (filter?: {
    fiscal_year?: number;
    statuses?: PaymentStatus[];
    school_id?: number | null;
    student_id?: number;
    created_date?: string;
  }) => ipcRenderer.invoke('payments:list', filter),
  importRosterFiles: (payload?: { filePaths?: string[]; fiscalYear?: number; defaultAmount?: number | null }) =>
    ipcRenderer.invoke('roster:import-files', payload),
});
