import type {
  AppConfig,
  ApprovePaymentInput,
  BackupMeta,
  ExcelExportColumn,
  ExcelExportResult,
  IngestPageInput,
  IngestPageResult,
  OcrPageItem,
  Payment,
  PaymentReviewItem,
  PaymentStatus,
  ReviewSummary,
  School,
  SchoolProgress,
  Student,
  StudentPaymentSummary,
} from '../shared/types';
import type { SchoolLayoutTemplate, SchoolTemplateRecord } from '../shared/template';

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
      // Ver1 互換 + 複数PDF・レイアウトヒント対応
      analyzeImage: (
        image: string,
        layoutHint?: string | null,
      ) => Promise<OcrPageItem[] | { error: string; rawText?: string }>;
      onOpenFile: (callback: (fileData: { name: string; content: Uint8Array }) => void) => () => void;
      onOpenFiles: (callback: (files: { name: string; content: Uint8Array }[]) => void) => () => void;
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
      updateSchool: (payload: {
        id: number;
        patch: Partial<Omit<School, 'id' | 'created_at'>>;
      }) => Promise<School | null>;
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
      }) => Promise<{
        canceled: boolean;
        results: RosterImportResult[];
        errors: string[];
        reconciled?: { updatedCount: number; schoolsCreated: number; autoMatchedCount: number };
      }>;

      // Ver2.0 検品・台帳（Phase 3）
      reconcilePayments: (fiscalYear?: number) => Promise<{
        updatedCount: number;
        schoolsCreated: number;
        autoMatchedCount: number;
      }>;
      listReviewItems: (filter?: {
        fiscal_year?: number;
        statuses?: PaymentStatus[];
        school_id?: number | null;
      }) => Promise<PaymentReviewItem[]>;
      getReviewSummary: (fiscalYear?: number) => Promise<ReviewSummary>;
      approvePayment: (input: ApprovePaymentInput) => Promise<{ payment: PaymentReviewItem; aliasLearned: boolean }>;
      bulkApproveAutoMatches: (payload?: {
        fiscalYear?: number;
        paymentIds?: number[];
      }) => Promise<{ approvedCount: number }>;
      holdPayment: (input: ApprovePaymentInput & { reviewReason?: string | null }) => Promise<PaymentReviewItem>;
      ignorePayment: (payload: { paymentId: number; memo?: string | null }) => Promise<{ success: boolean }>;
      deletePayment: (payload: { paymentId: number }) => Promise<{ deleted: boolean }>;
      bulkDeletePayments: (payload: { paymentIds: number[] }) => Promise<{ deletedCount: number }>;
      searchStudents: (payload: {
        schoolId: number;
        query: string;
        fiscalYear?: number;
        limit?: number;
      }) => Promise<Student[]>;
      listStudents: (payload: { schoolId: number; fiscalYear?: number }) => Promise<Student[]>;
      getSchoolProgress: (fiscalYear?: number) => Promise<SchoolProgress[]>;
      getSchoolDetail: (payload: {
        schoolId: number;
        fiscalYear?: number;
      }) => Promise<{ school: School | null; summary: StudentPaymentSummary[]; payments: PaymentReviewItem[] }>;
      readPdfBytes: (relPath: string) => Promise<Uint8Array | null>;

      // Ver2.0 Excelシート出力・バックアップ（Phase 4）
      exportSchoolExcel: (payload: {
        schoolId: number;
        fiscalYear?: number;
        outputPath?: string;
        columns?: ExcelExportColumn[];
      }) => Promise<ExcelExportResult>;
      createBackup: () => Promise<BackupMeta>;
      listBackups: () => Promise<BackupMeta[]>;
      restoreBackup: (payload?: {
        backupDir?: string;
      }) => Promise<{ canceled: boolean; restoredDbBytes?: number; imageFileCount?: number; pdfFileCount?: number }>;
      showInFolder: (fullPath: string) => Promise<void>;

      // Ver2.0 学校別用紙テンプレート
      listSchoolTemplates: () => Promise<SchoolTemplateRecord[]>;
      getSchoolTemplate: (schoolId: number) => Promise<SchoolTemplateRecord | null>;
      saveSchoolTemplate: (payload: {
        schoolId: number;
        layout: Partial<SchoolLayoutTemplate>;
        ocrHint?: string | null;
        sampleImageDataUrl?: string | null;
      }) => Promise<SchoolTemplateRecord>;
      deleteSchoolTemplate: (schoolId: number) => Promise<{ success: boolean }>;
      detectSlipLayout: (
        imageBase64: string,
      ) => Promise<{ layout: SchoolLayoutTemplate; ocrHint: string } | { error: string }>;
    };
  }
}
