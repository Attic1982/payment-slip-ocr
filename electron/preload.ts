import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppConfig,
  ApprovePaymentInput,
  ExcelExportColumn,
  IngestPageInput,
  PaymentStatus,
  School,
} from '../src/shared/types';
import type { SchoolLayoutTemplate } from '../src/shared/template';

contextBridge.exposeInMainWorld('electron', {
  // Ver1 互換 + Mac/複数PDF対応
  analyzeImage: (image: string, layoutHint?: string | null) =>
    ipcRenderer.invoke('analyze-image', image, layoutHint),
  onOpenFile: (callback: (fileData: { name: string; content: Uint8Array }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: { name: string; content: Uint8Array }) =>
      callback(value);
    ipcRenderer.on('open-file', listener);
    return () => ipcRenderer.removeListener('open-file', listener);
  },
  onOpenFiles: (callback: (files: { name: string; content: Uint8Array }[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, value: { name: string; content: Uint8Array }[]) =>
      callback(value);
    ipcRenderer.on('open-files', listener);
    return () => ipcRenderer.removeListener('open-files', listener);
  },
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
  updateSchool: (payload: { id: number; patch: Partial<Omit<School, 'id' | 'created_at'>> }) =>
    ipcRenderer.invoke('schools:update', payload),
  listPayments: (filter?: {
    fiscal_year?: number;
    statuses?: PaymentStatus[];
    school_id?: number | null;
    student_id?: number;
    created_date?: string;
  }) => ipcRenderer.invoke('payments:list', filter),
  importRosterFiles: (payload?: { filePaths?: string[]; fiscalYear?: number; defaultAmount?: number | null }) =>
    ipcRenderer.invoke('roster:import-files', payload),

  // Ver2.0 検品・台帳（Phase 3）
  reconcilePayments: (fiscalYear?: number) => ipcRenderer.invoke('review:reconcile', fiscalYear),
  listReviewItems: (filter?: { fiscal_year?: number; statuses?: PaymentStatus[]; school_id?: number | null }) =>
    ipcRenderer.invoke('review:list', filter),
  getReviewSummary: (fiscalYear?: number) => ipcRenderer.invoke('review:summary', fiscalYear),
  approvePayment: (input: ApprovePaymentInput) => ipcRenderer.invoke('review:approve', input),
  bulkApproveAutoMatches: (payload?: { fiscalYear?: number; paymentIds?: number[] }) =>
    ipcRenderer.invoke('review:bulk-approve', payload),
  holdPayment: (input: ApprovePaymentInput & { reviewReason?: string | null }) =>
    ipcRenderer.invoke('review:hold', input),
  ignorePayment: (payload: { paymentId: number; memo?: string | null }) =>
    ipcRenderer.invoke('review:ignore', payload),
  deletePayment: (payload: { paymentId: number }) =>
    ipcRenderer.invoke('review:delete', payload),
  bulkDeletePayments: (payload: { paymentIds: number[] }) =>
    ipcRenderer.invoke('review:bulk-delete', payload),
  searchStudents: (payload: { schoolId: number; query: string; fiscalYear?: number; limit?: number }) =>
    ipcRenderer.invoke('students:search', payload),
  listStudents: (payload: { schoolId: number; fiscalYear?: number }) =>
    ipcRenderer.invoke('students:list', payload),
  getSchoolProgress: (fiscalYear?: number) => ipcRenderer.invoke('ledger:schools', fiscalYear),
  getSchoolDetail: (payload: { schoolId: number; fiscalYear?: number }) =>
    ipcRenderer.invoke('ledger:school-detail', payload),
  readPdfBytes: (relPath: string) => ipcRenderer.invoke('pdf:read-bytes', relPath),

  // Ver2.0 Excelシート出力・バックアップ（Phase 4）
  exportSchoolExcel: (payload: {
    schoolId: number;
    fiscalYear?: number;
    outputPath?: string;
    columns?: ExcelExportColumn[];
  }) => ipcRenderer.invoke('excel:export-school', payload),
  createBackup: () => ipcRenderer.invoke('backup:create'),
  listBackups: () => ipcRenderer.invoke('backup:list'),
  restoreBackup: (payload?: { backupDir?: string }) => ipcRenderer.invoke('backup:restore', payload),
  showInFolder: (fullPath: string) => ipcRenderer.invoke('shell:show-in-folder', fullPath),

  // Ver2.0 学校別用紙テンプレート
  listSchoolTemplates: () => ipcRenderer.invoke('templates:list'),
  getSchoolTemplate: (schoolId: number) => ipcRenderer.invoke('templates:get', schoolId),
  saveSchoolTemplate: (payload: {
    schoolId: number;
    layout: Partial<SchoolLayoutTemplate>;
    ocrHint?: string | null;
    sampleImageDataUrl?: string | null;
  }) => ipcRenderer.invoke('templates:save', payload),
  deleteSchoolTemplate: (schoolId: number) => ipcRenderer.invoke('templates:delete', schoolId),
  detectSlipLayout: (imageBase64: string) => ipcRenderer.invoke('templates:detect', imageBase64),
});
