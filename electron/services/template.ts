/**
 * 学校別振込用紙レイアウトテンプレートの保存・取得・削除
 */
import fs from 'fs';
import path from 'path';
import type { DB } from '../db/connection';
import { nn } from '../db/connection';
import { getSchool } from '../db/repo';
import { resolveSafeDataPath, toPosixRelPath } from '../config';
import {
  buildLayoutOcrHint,
  mergeWithDefaultTemplate,
  type SchoolLayoutTemplate,
  type SchoolTemplateRecord,
} from '../../src/shared/template';

interface RawTemplateRow {
  id: number;
  school_id: number;
  sample_image_path: string | null;
  layout_json: string;
  ocr_hint: string | null;
  updated_at: string;
}

function rowToRecord(r: RawTemplateRow): SchoolTemplateRecord {
  let parsed: Partial<SchoolLayoutTemplate> | null = null;
  try {
    parsed = JSON.parse(r.layout_json) as Partial<SchoolLayoutTemplate>;
  } catch {
    parsed = null;
  }
  return {
    id: Number(r.id),
    school_id: Number(r.school_id),
    sample_image_path: r.sample_image_path ?? null,
    layout: mergeWithDefaultTemplate(parsed),
    ocr_hint: r.ocr_hint ?? null,
    updated_at: r.updated_at,
  };
}

export function listSchoolTemplates(db: DB): SchoolTemplateRecord[] {
  const rows = db
    .prepare('SELECT * FROM school_templates ORDER BY school_id')
    .all() as unknown as RawTemplateRow[];
  return rows.map(rowToRecord);
}

export function getSchoolTemplate(db: DB, schoolId: number): SchoolTemplateRecord | null {
  const row = db
    .prepare('SELECT * FROM school_templates WHERE school_id = ?')
    .get(schoolId) as unknown as RawTemplateRow | undefined;
  return row ? rowToRecord(row) : null;
}

function decodeDataUrl(dataUrl: string): Buffer {
  const base64 = dataUrl.replace(/^data:[^;]+;base64,/u, '');
  return Buffer.from(base64, 'base64');
}

export function saveSchoolTemplate(
  db: DB,
  dataDir: string,
  input: {
    schoolId: number;
    layout: Partial<SchoolLayoutTemplate>;
    ocrHint?: string | null;
    sampleImageDataUrl?: string | null;
  },
): SchoolTemplateRecord {
  const school = getSchool(db, input.schoolId);
  if (!school) {
    throw new Error(`学校 ID=${input.schoolId} が見つかりません`);
  }

  const existing = getSchoolTemplate(db, input.schoolId);
  let samplePath = existing?.sample_image_path ?? null;

  if (input.sampleImageDataUrl) {
    const safeCode = school.school_code.replace(/[^a-zA-Z0-9_-]/gu, '_') || `school_${school.id}`;
    const dir = path.join(path.resolve(dataDir), 'templates');
    fs.mkdirSync(dir, { recursive: true });
    const full = path.join(dir, `${safeCode}.jpg`);
    fs.writeFileSync(full, decodeDataUrl(input.sampleImageDataUrl));
    samplePath = toPosixRelPath(dataDir, full);
  }

  const mergedLayout = mergeWithDefaultTemplate(input.layout);
  const ocrHint =
    input.ocrHint !== undefined
      ? input.ocrHint
      : buildLayoutOcrHint(mergedLayout);

  db.prepare(
    `INSERT INTO school_templates (school_id, sample_image_path, layout_json, ocr_hint, updated_at)
     VALUES (:sid, :sample, :layout, :hint, datetime('now','localtime'))
     ON CONFLICT(school_id) DO UPDATE SET
       sample_image_path = COALESCE(excluded.sample_image_path, school_templates.sample_image_path),
       layout_json = excluded.layout_json,
       ocr_hint = excluded.ocr_hint,
       updated_at = datetime('now','localtime')`,
  ).run({
    sid: input.schoolId,
    sample: nn(samplePath),
    layout: JSON.stringify(mergedLayout),
    hint: nn(ocrHint),
  });

  return getSchoolTemplate(db, input.schoolId)!;
}

export function deleteSchoolTemplate(db: DB, dataDir: string, schoolId: number): void {
  const existing = getSchoolTemplate(db, schoolId);
  if (existing?.sample_image_path) {
    const full = resolveSafeDataPath(dataDir, existing.sample_image_path);
    if (full && fs.existsSync(full)) {
      try {
        fs.unlinkSync(full);
      } catch {
        // ignore
      }
    }
  }
  db.prepare('DELETE FROM school_templates WHERE school_id = ?').run(schoolId);
}
