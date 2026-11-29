import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../electron/db/connection';
import { upsertSchool } from '../electron/db/repo';
import { parseDetectedLayoutText } from '../electron/ocr/vertex';
import {
  deleteSchoolTemplate,
  getSchoolTemplate,
  listSchoolTemplates,
  saveSchoolTemplate,
} from '../electron/services/template';
import { buildLayoutOcrHint, DEFAULT_LAYOUT_TEMPLATE } from '../src/shared/template';

const DUMMY_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-tpl-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('school layout templates', () => {
  it('テンプレートの保存・取得・一覧・削除ができる', () => {
    const dataDir = makeTmpDir();
    const db = openDatabase(':memory:');
    const schoolId = upsertSchool(db, { school_code: 'S001', name: '立川五中' });

    expect(listSchoolTemplates(db)).toEqual([]);

    const saved = saveSchoolTemplate(db, dataDir, {
      schoolId,
      layout: {
        ...DEFAULT_LAYOUT_TEMPLATE,
        cropName: { x: 0.04, y: 0.28, w: 0.65, h: 0.5 },
      },
      sampleImageDataUrl: DUMMY_JPEG,
    });

    expect(saved.school_id).toBe(schoolId);
    expect(saved.layout.cropName.y).toBe(0.28);
    expect(saved.sample_image_path).toBe('templates/S001.jpg');
    expect(saved.ocr_hint).toContain('取扱年月日');
    expect(fs.existsSync(path.join(dataDir, 'templates/S001.jpg'))).toBe(true);

    expect(getSchoolTemplate(db, schoolId)?.id).toBe(saved.id);
    expect(listSchoolTemplates(db)).toHaveLength(1);

    deleteSchoolTemplate(db, dataDir, schoolId);
    expect(getSchoolTemplate(db, schoolId)).toBeNull();
    expect(fs.existsSync(path.join(dataDir, 'templates/S001.jpg'))).toBe(false);
    db.close();
  });

  it('parseDetectedLayoutText は 0〜1000 の座標を 0〜1 に変換し欠損項目を補完する', () => {
    const raw = JSON.stringify({
      cropName: [300, 50, 780, 670],
      fieldPaymentDate: [310, 710, 380, 960],
    });
    const layout = parseDetectedLayoutText(raw);
    expect(layout.cropName).toEqual({ x: 0.05, y: 0.3, w: 0.62, h: 0.48 });
    expect(layout.fieldPaymentDate).toEqual({ x: 0.71, y: 0.31, w: 0.25, h: 0.07 });
    // 未指定項目はデフォルト補完
    expect(layout.cropAmount1).toEqual(DEFAULT_LAYOUT_TEMPLATE.cropAmount1);
  });

  it('buildLayoutOcrHint は座標テキストと補足メモを含む', () => {
    const hint = buildLayoutOcrHint(DEFAULT_LAYOUT_TEMPLATE, '右側の取扱年月日のみ');
    expect(hint).toContain('取扱年月日(paymentDate)');
    expect(hint).toContain('補足メモ: 右側の取扱年月日のみ');
  });
});
