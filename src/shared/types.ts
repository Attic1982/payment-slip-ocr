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
