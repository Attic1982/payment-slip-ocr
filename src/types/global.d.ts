import type {
  AppConfig,
  IngestPageInput,
  IngestPageResult,
  OcrPageItem,
  Payment,
  PaymentStatus,
  School,
} from '../shared/types';

export {};

export interface RosterImportResult {
  file: string;
  schoolId: number;
  schoolCode: string;
  schoolName: string;
  schoolCreated: boolean;
  inserted: number;
  updated: number;
  classes: { class_name: string; class_label: string; class_order: number; count: number }[];
  warnings: string[];
}

declare global {
  interface Window {
    electron: {
      // Ver1 互換
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      analyzeImage: (image: string) => Promise<any>;
      onOpenFile: (callback: (fileData: { name: string; content: Uint8Array }) => void) => void;
      saveServiceKey: (jsonText: string) => Promise<{ success: boolean; error?: string }>;
      checkServiceKey: () => Promise<boolean>;
      getModelName: () => Promise<string>;
      saveModelName: (modelName: string) => Promise<{ success: boolean; error?: string }>;

      // Ver2.0 設定
      getConfig: () => Promise<{ config: AppConfig; resolvedDataDir: string; hasServiceKey: boolean }>;
      updateConfig: (patch: Partial<AppConfig>) => Promise<{ config: AppConfig; resolvedDataDir: string }>;
      selectDataDir: () => Promise<{ canceled: boolean; config?: AppConfig; resolvedDataDir?: string }>;

      // Ver2.0 取込パイプライン
      savePdf: (payload: { fileName: string; bytes: Uint8Array; fiscalYear?: number }) => Promise<{ pdfPath: string }>;
      ingestPage: (input: IngestPageInput) => Promise<IngestPageResult>;

      // Ver2.0 基本参照・名簿インポート
      listSchools: () => Promise<School[]>;
      listPayments: (filter?: {
        fiscal_year?: number;
        statuses?: PaymentStatus[];
        school_id?: number | null;
        student_id?: number;
        created_date?: string;
      }) => Promise<Payment[]>;
      importRosterFiles: (payload?: {
        filePaths?: string[];
        fiscalYear?: number;
        defaultAmount?: number | null;
      }) => Promise<{ canceled: boolean; results: RosterImportResult[]; errors: string[] }>;
    };
  }
}
