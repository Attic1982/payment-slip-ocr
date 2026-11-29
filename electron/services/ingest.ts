/**
 * OCR 取込パイプライン
 *   - 元PDFを data/pdfs/{年度}/{取込日YYYYMMDD}/{元ファイル名} に保存
 *   - 1ページ分のOCR結果に対して学校特定 → 3段階氏名照合 → ステータス判定
 *   - payments レコード登録 & クロップ画像を data/images/{年度}/{学校コード|_unassigned}/ に保存
 *   - 学校変更時にクロップ画像を該当学校フォルダへ移動
 */
import fs from 'fs';
import path from 'path';
import type { DB } from '../db/connection';
import {
  countActivePayments,
  findOrCreateSchoolByName,
  getAliasesForSchool,
  getPayment,
  getRoster,
  getSchool,
  insertPayment,
  listPayments,
  resolveExpectedAmount,
  updatePayment,
} from '../db/repo';
import { resolveSafeDataPath, toPosixRelPath } from '../config';
import { parsePaymentDate, todayYmd } from '../../src/shared/dateParse';
import { decideStatus, matchStudent, type MatchResult } from '../../src/shared/matching';
import { parseAmount } from '../../src/shared/normalize';
import type { IngestPageInput, IngestPageResult } from '../../src/shared/types';

export const UNASSIGNED_FOLDER = '_unassigned';

/** ファイル名として危険な文字をサニタイズ */
function sanitizeFileName(name: string): string {
  const base = path.basename(name).replace(/[<>:"/\\|?*\u0000-\u001F]/gu, '_').trim();
  return base || 'upload.pdf';
}

/** フォルダ名として安全な学校コード（念のためサニタイズ） */
function safeFolderName(code: string): string {
  const cleaned = code.replace(/[^a-zA-Z0-9_-]/gu, '_').trim();
  return cleaned || UNASSIGNED_FOLDER;
}

/** DataURL からバイナリ Buffer を取り出す */
function decodeDataUrl(dataUrl: string): Buffer {
  const base64 = dataUrl.replace(/^data:[^;]+;base64,/u, '');
  return Buffer.from(base64, 'base64');
}

/**
 * 元PDFを data/pdfs/{年度}/{YYYYMMDD}/{元ファイル名} へ保存し、
 * data/ からの相対パス（POSIXスラッシュ区切り）を返す。
 * 同名ファイルがある場合は _1, _2... を付けて上書きを防ぐ。
 */
export function savePdfToDataDir(
  dataDir: string,
  fiscalYear: number,
  originalFileName: string,
  pdfBytes: Buffer | Uint8Array,
  today: string = todayYmd(),
): string {
  const yyyymmdd = today.replace(/-/gu, '');
  const dir = path.join(path.resolve(dataDir), 'pdfs', String(fiscalYear), yyyymmdd);
  fs.mkdirSync(dir, { recursive: true });

  const safeName = sanitizeFileName(originalFileName);
  const ext = path.extname(safeName) || '.pdf';
  const stem = path.basename(safeName, ext);

  let candidate = path.join(dir, `${stem}${ext}`);
  let seq = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${stem}_${seq}${ext}`);
    seq += 1;
  }

  fs.writeFileSync(candidate, Buffer.from(pdfBytes));
  return toPosixRelPath(dataDir, candidate);
}

/** クロップ画像を保存し、data/ からの相対パスを返す */
function saveCropImage(
  dataDir: string,
  fiscalYear: number,
  schoolFolder: string,
  paymentId: number,
  kind: 'name' | 'amount',
  dataUrl: string,
): string {
  const dir = path.join(path.resolve(dataDir), 'images', String(fiscalYear), schoolFolder);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${paymentId}_${kind}.jpg`);
  fs.writeFileSync(filePath, decodeDataUrl(dataUrl));
  return toPosixRelPath(dataDir, filePath);
}

/**
 * 1ページ分のOCR結果を氏名照合し、payments へ登録してクロップ画像を保存する。
 */
export function ingestPaymentPage(
  db: DB,
  dataDir: string,
  input: IngestPageInput & { fiscalYear: number },
  today: string = todayYmd(),
): IngestPageResult {
  const { fiscalYear, ocr } = input;
  const ocrAmount = parseAmount(ocr.actualPaidAmount);
  const ocrBilledAmount = parseAmount(ocr.transferAmount);
  const parsedDate = parsePaymentDate(ocr.paymentDate, fiscalYear, today);

  // 1. 学校特定（印刷されている有効な学校名が未登録なら自動登録）
  const schoolRes = findOrCreateSchoolByName(db, ocr.schoolName);
  const schoolId = schoolRes?.schoolId ?? null;
  const school = schoolId !== null ? getSchool(db, schoolId) : undefined;

  // 2. 生徒の3段階マッチング
  let match: MatchResult | null = null;
  let matchedStudentName: string | null = null;
  let matchedClassName: string | null = null;
  let expectedAmount: number | null = null;
  let existingPaymentCount = 0;

  if (schoolId !== null) {
    const roster = getRoster(db, fiscalYear, schoolId);
    const aliases = getAliasesForSchool(db, fiscalYear, schoolId);
    match = matchStudent({ ocrName: ocr.name, ocrClass: ocr.className }, roster, aliases);

    if (match.studentId !== null) {
      const st = roster.find((r) => r.id === match!.studentId);
      matchedStudentName = st?.name ?? null;
      matchedClassName = st?.class_name ?? null;
      expectedAmount = resolveExpectedAmount(db, match.studentId);
      existingPaymentCount = countActivePayments(db, match.studentId);
    }
  }

  // 3. ステータス判定
  const decision = decideStatus({
    schoolId,
    match,
    expectedAmount,
    paidAmount: ocrAmount,
    existingPaymentCount,
    dateValid: parsedDate.valid,
    dateReason: parsedDate.reason,
  });

  // 4. payments レコード登録
  const paymentId = insertPayment(db, {
    fiscal_year: fiscalYear,
    school_id: schoolId,
    student_id: match?.studentId ?? null,
    ocr_school_name: ocr.schoolName || null,
    ocr_class_text: ocr.className || null,
    ocr_name: ocr.name || null,
    ocr_amount: ocrAmount,
    ocr_billed_amount: ocrBilledAmount,
    ocr_payment_date: ocr.paymentDate ?? null,
    paid_amount: ocrAmount,
    payment_date: parsedDate.date,
    pdf_path: input.pdfPath ?? null,
    pdf_page_no: input.pdfPageNo ?? null,
    crop_name_path: null,
    crop_amount_path: null,
    status: decision.status,
    review_reason: decision.reasons.length > 0 ? decision.reasons.join(' / ') : null,
    memo: null,
  });

  // 5. クロップ画像を学校コード別フォルダ（未特定なら _unassigned）へ保存
  const schoolFolder = school ? safeFolderName(school.school_code) : UNASSIGNED_FOLDER;
  const cropNamePath = input.cropNameDataUrl
    ? saveCropImage(dataDir, fiscalYear, schoolFolder, paymentId, 'name', input.cropNameDataUrl)
    : null;
  const cropAmountPath = input.cropAmountDataUrl
    ? saveCropImage(dataDir, fiscalYear, schoolFolder, paymentId, 'amount', input.cropAmountDataUrl)
    : null;

  if (cropNamePath || cropAmountPath) {
    updatePayment(db, paymentId, {
      crop_name_path: cropNamePath,
      crop_amount_path: cropAmountPath,
    });
  }

  const payment = getPayment(db, paymentId)!;
  return {
    payment,
    schoolName: school?.name ?? null,
    matchedStudentName,
    matchedClassName,
    matchTier: match?.tier ?? null,
    reasons: decision.reasons,
  };
}

/**
 * 検品時に伝票の学校が確定・変更された場合、クロップ画像を
 * data/images/{年度}/{新学校コード}/ へ移動してDBの相対パスを更新する。
 */
export function movePaymentImagesToSchool(
  db: DB,
  dataDir: string,
  paymentId: number,
  newSchoolId: number | null,
): { crop_name_path: string | null; crop_amount_path: string | null } {
  const payment = getPayment(db, paymentId);
  if (!payment) {
    return { crop_name_path: null, crop_amount_path: null };
  }
  const school = newSchoolId !== null ? getSchool(db, newSchoolId) : undefined;
  const targetFolder = school ? safeFolderName(school.school_code) : UNASSIGNED_FOLDER;
  const targetDir = path.join(path.resolve(dataDir), 'images', String(payment.fiscal_year), targetFolder);

  const moveOne = (relPath: string | null, kind: 'name' | 'amount'): string | null => {
    if (!relPath) return null;
    const src = resolveSafeDataPath(dataDir, relPath);
    if (!src || !fs.existsSync(src)) return relPath;
    fs.mkdirSync(targetDir, { recursive: true });
    const dest = path.join(targetDir, `${paymentId}_${kind}.jpg`);
    if (path.resolve(src) === path.resolve(dest)) return relPath;
    fs.renameSync(src, dest);
    return toPosixRelPath(dataDir, dest);
  };

  const nextName = moveOne(payment.crop_name_path, 'name');
  const nextAmount = moveOne(payment.crop_amount_path, 'amount');
  if (nextName !== payment.crop_name_path || nextAmount !== payment.crop_amount_path) {
    updatePayment(db, paymentId, {
      crop_name_path: nextName,
      crop_amount_path: nextAmount,
    });
  }
  return { crop_name_path: nextName, crop_amount_path: nextAmount };
}

/**
 * 未承認伝票（NEEDS_REVIEW / AUTO_MATCH）を現在の学校マスタ・名簿・別名辞書で氏名再照合する。
 * - school_id が未特定の伝票は ocr_school_name から自動登録・紐づけ＆画像移動を行う。
 * - 名簿が後から取り込まれた場合も生徒紐づけ・ステータスを最新化する。
 */
export function reconcilePendingPayments(
  db: DB,
  dataDir: string,
  fiscalYear: number,
  today: string = todayYmd(),
): { updatedCount: number; schoolsCreated: number; autoMatchedCount: number } {
  const pending = listPayments(db, {
    fiscal_year: fiscalYear,
    statuses: ['NEEDS_REVIEW', 'AUTO_MATCH'],
  });

  let updatedCount = 0;
  let schoolsCreated = 0;
  let autoMatchedCount = 0;

  for (const p of pending) {
    let schoolId = p.school_id;
    let changed = false;

    if (schoolId === null && p.ocr_school_name) {
      const res = findOrCreateSchoolByName(db, p.ocr_school_name);
      if (res) {
        schoolId = res.schoolId;
        if (res.created) schoolsCreated += 1;
        changed = true;
      }
    }

    let match: MatchResult | null = null;
    let studentId: number | null = null;
    let expectedAmount: number | null = null;
    let existingPaymentCount = 0;

    if (schoolId !== null) {
      const roster = getRoster(db, fiscalYear, schoolId);
      const aliases = getAliasesForSchool(db, fiscalYear, schoolId);
      match = matchStudent({ ocrName: p.ocr_name, ocrClass: p.ocr_class_text }, roster, aliases);
      studentId = match.studentId;
      if (studentId !== null) {
        expectedAmount = resolveExpectedAmount(db, studentId);
        existingPaymentCount = countActivePayments(db, studentId, p.id);
      }
    }

    const parsedDate = parsePaymentDate(p.payment_date ?? p.ocr_payment_date, fiscalYear, today);
    const paidAmount = p.paid_amount ?? p.ocr_amount;
    const decision = decideStatus({
      schoolId,
      match,
      expectedAmount,
      paidAmount,
      existingPaymentCount,
      dateValid: parsedDate.valid,
      dateReason: parsedDate.reason,
    });
    const nextReason = decision.reasons.length > 0 ? decision.reasons.join(' / ') : null;

    if (
      schoolId !== p.school_id ||
      studentId !== p.student_id ||
      decision.status !== p.status ||
      nextReason !== p.review_reason ||
      parsedDate.date !== p.payment_date
    ) {
      updatePayment(db, p.id, {
        school_id: schoolId,
        student_id: studentId,
        payment_date: parsedDate.date,
        status: decision.status,
        review_reason: nextReason,
      });
      changed = true;
    }

    if (schoolId !== null && schoolId !== p.school_id) {
      movePaymentImagesToSchool(db, dataDir, p.id, schoolId);
    }

    if (changed) {
      updatedCount += 1;
      if (decision.status === 'AUTO_MATCH' && p.status !== 'AUTO_MATCH') {
        autoMatchedCount += 1;
      }
    }
  }

  return { updatedCount, schoolsCreated, autoMatchedCount };
}
