import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../electron/db/connection';
import { listSchools, listStudents, upsertSchool, upsertStudent } from '../electron/db/repo';
import { createBackup, listBackups, restoreBackup } from '../electron/services/backup';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-backup-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('backup & restore', () => {
  it('DB（WALモード）・images/・pdfs/ をバックアップし、変更後の状態をリストアで元に戻せる', () => {
    const dataDir = makeTmpDir();
    const dbPath = path.join(dataDir, 'ocr.db');

    // 画像・PDFのダミーファイルを配置
    fs.mkdirSync(path.join(dataDir, 'images', '2026', 'S001'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'images', '2026', 'S001', '1_name.jpg'), 'img1');
    fs.mkdirSync(path.join(dataDir, 'pdfs', '2026', '20261128'), { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'pdfs', '2026', '20261128', 'a.pdf'), 'pdf1');

    let db = openDatabase(dbPath);
    const schoolId = upsertSchool(db, {
      school_code: 'S001',
      name: '草花小学校',
      default_amount: 10000,
    });
    upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '1',
      class_order: 1,
      attendance_no: 1,
      name: '山田 太郎',
    });

    // バックアップ実行
    const meta = createBackup(db, dataDir, { now: new Date('2026-11-28T15:00:00Z') });
    expect(meta.imageFileCount).toBe(1);
    expect(meta.pdfFileCount).toBe(1);
    expect(meta.dbBytes).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(meta.backupDir, 'ocr.db'))).toBe(true);
    expect(fs.existsSync(path.join(meta.backupDir, 'images', '2026', 'S001', '1_name.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(meta.backupDir, 'pdfs', '2026', '20261128', 'a.pdf'))).toBe(true);

    const listed = listBackups(dataDir);
    expect(listed).toHaveLength(1);
    expect(listed[0].name).toBe(meta.name);

    // バックアップ後にデータを追加・画像を変更
    upsertStudent(db, {
      fiscal_year: 2026,
      school_id: schoolId,
      class_name: '1',
      class_order: 1,
      attendance_no: 2,
      name: '追加 生徒',
    });
    fs.writeFileSync(path.join(dataDir, 'images', '2026', 'S001', '2_name.jpg'), 'img2');
    expect(listStudents(db, 2026, schoolId)).toHaveLength(2);

    // リストア実行（DBクローズ → 置換 → 再オープン）
    const restored = restoreBackup(meta.backupDir, dataDir, {
      beforeReplace: () => {
        db.close();
      },
      afterReplace: () => {
        db = openDatabase(dbPath);
      },
    });

    expect(restored.imageFileCount).toBe(1);
    expect(restored.pdfFileCount).toBe(1);
    expect(listSchools(db)).toHaveLength(1);
    expect(listStudents(db, 2026, schoolId).map((s) => s.name)).toEqual(['山田 太郎']);
    expect(fs.existsSync(path.join(dataDir, 'images', '2026', 'S001', '2_name.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'ocr.db.before_restore'))).toBe(true);

    db.close();
  });

  it('ocr.db が存在しないフォルダからのリストアはエラーになる', () => {
    const dataDir = makeTmpDir();
    const emptyBackup = makeTmpDir();
    expect(() => restoreBackup(emptyBackup, dataDir)).toThrow('ocr.db');
  });
});
