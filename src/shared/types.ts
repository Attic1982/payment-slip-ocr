/** 画面・メインプロセス共通の型定義 */

export type PaymentStatus = 'AUTO_MATCH' | 'NEEDS_REVIEW' | 'APPROVED' | 'IGNORED';

export interface School {
  id: number;
  school_code: string;
  name: string;
  short_names: string;
  default_amount: number | null;
  created_at: string;
}

export interface Student {
  id: number;
  fiscal_year: number;
  school_id: number;
  class_name: string;
  class_order: number;
  attendance_no: number;
  name: string;
  norm_name: string;
  kana: string | null;
  expected_amount: number | null;
  memo: string | null;
}

export interface Payment {
  id: number;
  fiscal_year: number;
  school_id: number | null;
  student_id: number | null;
  ocr_school_name: string | null;
  ocr_class_text: string | null;
  ocr_name: string | null;
  ocr_amount: number | null;
  ocr_billed_amount: number | null;
  ocr_payment_date: string | null;
  paid_amount: number | null;
  payment_date: string | null;
  pdf_path: string | null;
  pdf_page_no: number | null;
  crop_name_path: string | null;
  crop_amount_path: string | null;
  status: PaymentStatus;
  review_reason: string | null;
  memo: string | null;
  created_at: string;
  approved_at: string | null;
}

export interface StudentPaymentSummary {
  student_id: number;
  fiscal_year: number;
  school_id: number;
  school_code: string;
  school_name: string;
  class_name: string;
  class_order: number;
  attendance_no: number;
  name: string;
  kana: string | null;
  memo: string | null;
  expected_amount: number | null;
  total_paid: number;
  diff_amount: number;
  latest_payment_date: string | null;
  payment_count: number;
  payment_status: '未納' | '入金済' | '過不足あり';
  payment_memos: string | null;
}

/** Excelシート基本出力列 */
export type ExcelBaseColumn =
  | 'attendance_no'
  | 'student_name'
  | 'expected_amount'
  | 'total_paid'
  | 'diff_amount'
  | 'payment_status'
  | 'latest_payment_date'
  | 'memo';

/** Excelシート出力に追加できるオプション列 */
export type ExcelExtraColumn =
  | 'kana'
  | 'class_name'
  | 'payment_count'
  | 'student_memo'
  | 'ocr_name'
  | 'ocr_billed_amount';

/** Excelシート出力列（基本列＋追加列） */
export type ExcelExportColumn = ExcelBaseColumn | ExcelExtraColumn;

/** アプリ全体の設定（app-config.json） */
export interface AppConfig {
  modelName: string;
  /** 空文字の場合は既定のデータフォルダ（exe隣またはプロジェクト直下の data/）を使用 */
  dataDir: string;
  /** 作業中の年度（4月始まりの学校年度） */
  fiscalYear: number;
  /** 互換保持用（現在は出力時に都度選択） */
  excelExtraColumns: ExcelExtraColumn[];
}

/** Vertex AI から返される1伝票分のOCR抽出結果 */
export interface OcrPageItem {
  schoolName: string;
  className: string;
  name: string;
  transferAmount: number | null;
  actualPaidAmount: number | null;
  paymentDate: string | null;
}

/** 1ページ分の取込リクエスト（レンダラー → メインプロセス） */
export interface IngestPageInput {
  fiscalYear?: number;
  ocr: OcrPageItem;
  /** data/ からの相対パス（例: pdfs/2026/20261128/test.pdf） */
  pdfPath: string | null;
  pdfPageNo: number | null;
  /** 氏名クロップ画像（data:image/jpeg;base64,...） */
  cropNameDataUrl?: string | null;
  /** 金額クロップ画像（data:image/jpeg;base64,...） */
  cropAmountDataUrl?: string | null;
}

/** 1ページ分の取込結果 */
export interface IngestPageResult {
  payment: Payment;
  schoolName: string | null;
  matchedStudentName: string | null;
  matchedClassName: string | null;
  matchTier: 1 | 2 | 3 | null;
  reasons: string[];
}

/** 検品リスト表示用の結合レコード */
export interface PaymentReviewItem extends Payment {
  school_code: string | null;
  school_name: string | null;
  student_name: string | null;
  student_class_name: string | null;
  student_attendance_no: number | null;
  expected_amount: number | null;
}

/** 検品画面の件数サマリー */
export interface ReviewSummary {
  todayAutoCount: number;
  todayReviewCount: number;
  todayApprovedCount: number;
  totalAutoCount: number;
  totalReviewCount: number;
  totalApprovedCount: number;
}

/** 検品：承認・保留リクエスト */
export interface ApprovePaymentInput {
  paymentId: number;
  schoolId: number | null;
  studentId: number | null;
  paidAmount: number | null;
  paymentDate: string | null;
  memo: string | null;
}

/** 学校別進捗サマリー（台帳一覧用） */
export interface SchoolProgress {
  school_id: number;
  school_code: string;
  school_name: string;
  student_count: number;
  paid_count: number;
  unpaid_count: number;
  mismatch_count: number;
  review_count: number;
  pending_auto_count: number;
}

/** バックアップメタデータ */
export interface BackupMeta {
  name: string;
  backupDir: string;
  createdAt: string;
  dbBytes: number;
  imageFileCount: number;
  pdfFileCount: number;
}

/** Excelシート出力結果 */
export interface ExcelExportResult {
  canceled: boolean;
  outputPath?: string;
  schoolName?: string;
  studentCount?: number;
  sheetCount?: number;
}
