/**
 * ワンクリックバックアップ & リストア
 *
 * - SQLite DB は WAL モードで稼働中でも安全に単一整合ファイルとして取得できるよう
 *   `VACUUM INTO` で書き出す。
 * - `images/` および `pdfs/` フォルダを丸ごとコピーしてスナップショットを保存する。
 */
import fs from 'fs';
import path from 'path';
import type { DB } from '../db/connection';
import type { BackupMeta } from '../../src/shared/types';

function timestampForFolder(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function countFilesRecursive(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += countFilesRecursive(full);
    else if (entry.isFile()) total += 1;
  }
  return total;
}

/** Windows環境でも安定してディレクトリを再帰コピーし、コピーしたファイル数を返す */
function copyDirRecursive(srcDir: string, destDir: string): number {
  if (!fs.existsSync(srcDir)) return 0;
  fs.mkdirSync(destDir, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
      count += 1;
    }
  }
  return count;
}

/** Windows環境（日本語パス含む）でも確実にディレクトリを再帰削除する */
function removeDirRecursive(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeDirRecursive(full);
    } else {
      fs.unlinkSync(full);
    }
  }
  fs.rmdirSync(dir);
}

/**
 * DB + images/ + pdfs/ を `dataDir/backups/backup_YYYYMMDD_HHMMSS/` へバックアップする。
 */
export function createBackup(
  db: DB,
  dataDir: string,
  opts?: { backupRootDir?: string; now?: Date },
): BackupMeta {
  const baseDataDir = path.resolve(dataDir);
  const backupRoot = opts?.backupRootDir ? path.resolve(opts.backupRootDir) : path.join(baseDataDir, 'backups');
  fs.mkdirSync(backupRoot, { recursive: true });

  const stamp = timestampForFolder(opts?.now);
  let folderName = `backup_${stamp}`;
  let targetDir = path.join(backupRoot, folderName);
  let seq = 1;
  while (fs.existsSync(targetDir)) {
    folderName = `backup_${stamp}_${seq}`;
    targetDir = path.join(backupRoot, folderName);
    seq += 1;
  }
  fs.mkdirSync(targetDir, { recursive: true });

  // 1. SQLite DB を VACUUM INTO で安全にスナップショット（WALの未反映分も含め完全整合）
  const destDbPath = path.join(targetDir, 'ocr.db');
  const escaped = destDbPath.replace(/'/gu, "''");
  db.exec(`VACUUM INTO '${escaped}'`);
  const dbBytes = fs.statSync(destDbPath).size;

  // 2. images/ フォルダをコピー
  const srcImages = path.join(baseDataDir, 'images');
  const destImages = path.join(targetDir, 'images');
  const imageFileCount = copyDirRecursive(srcImages, destImages);

  // 3. pdfs/ フォルダをコピー
  const srcPdfs = path.join(baseDataDir, 'pdfs');
  const destPdfs = path.join(targetDir, 'pdfs');
  const pdfFileCount = copyDirRecursive(srcPdfs, destPdfs);

  const meta: BackupMeta = {
    name: folderName,
    backupDir: targetDir,
    createdAt: (opts?.now ?? new Date()).toISOString(),
    dbBytes,
    imageFileCount,
    pdfFileCount,
  };
  fs.writeFileSync(path.join(targetDir, 'backup-meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  return meta;
}

/** data/backups/ 配下のバックアップ一覧を新しい順で返す */
export function listBackups(dataDir: string): BackupMeta[] {
  const backupRoot = path.join(path.resolve(dataDir), 'backups');
  if (!fs.existsSync(backupRoot)) return [];

  const result: BackupMeta[] = [];
  for (const entry of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(backupRoot, entry.name);
    const dbFile = path.join(dir, 'ocr.db');
    if (!fs.existsSync(dbFile)) continue;

    const metaFile = path.join(dir, 'backup-meta.json');
    if (fs.existsSync(metaFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(metaFile, 'utf8')) as Partial<BackupMeta>;
        result.push({
          name: entry.name,
          backupDir: dir,
          createdAt: parsed.createdAt ?? fs.statSync(dbFile).mtime.toISOString(),
          dbBytes: parsed.dbBytes ?? fs.statSync(dbFile).size,
          imageFileCount: parsed.imageFileCount ?? countFilesRecursive(path.join(dir, 'images')),
          pdfFileCount: parsed.pdfFileCount ?? countFilesRecursive(path.join(dir, 'pdfs')),
        });
        continue;
      } catch {
        // fallback below
      }
    }
    result.push({
      name: entry.name,
      backupDir: dir,
      createdAt: fs.statSync(dbFile).mtime.toISOString(),
      dbBytes: fs.statSync(dbFile).size,
      imageFileCount: countFilesRecursive(path.join(dir, 'images')),
      pdfFileCount: countFilesRecursive(path.join(dir, 'pdfs')),
    });
  }

  result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return result;
}

/**
 * バックアップフォルダから ocr.db / images/ / pdfs/ を復元する。
 * 呼び出し側は hooks.beforeReplace で稼働中のDB接続を閉じ、hooks.afterReplace で再接続すること。
 */
export function restoreBackup(
  backupDir: string,
  dataDir: string,
  hooks?: { beforeReplace?: () => void; afterReplace?: () => void },
): { restoredDbBytes: number; imageFileCount: number; pdfFileCount: number } {
  const srcDir = path.resolve(backupDir);
  const srcDb = path.join(srcDir, 'ocr.db');
  if (!fs.existsSync(srcDb)) {
    throw new Error('指定されたフォルダに ocr.db が見つかりません');
  }

  const baseDataDir = path.resolve(dataDir);
  fs.mkdirSync(baseDataDir, { recursive: true });

  hooks?.beforeReplace?.();

  const destDb = path.join(baseDataDir, 'ocr.db');
  if (fs.existsSync(destDb)) {
    fs.copyFileSync(destDb, path.join(baseDataDir, 'ocr.db.before_restore'));
  }
  for (const suffix of ['-wal', '-shm']) {
    const f = `${destDb}${suffix}`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  fs.copyFileSync(srcDb, destDb);

  const srcImages = path.join(srcDir, 'images');
  const destImages = path.join(baseDataDir, 'images');
  if (fs.existsSync(srcImages)) {
    removeDirRecursive(destImages);
    copyDirRecursive(srcImages, destImages);
  }

  const srcPdfs = path.join(srcDir, 'pdfs');
  const destPdfs = path.join(baseDataDir, 'pdfs');
  if (fs.existsSync(srcPdfs)) {
    removeDirRecursive(destPdfs);
    copyDirRecursive(srcPdfs, destPdfs);
  }

  hooks?.afterReplace?.();

  return {
    restoredDbBytes: fs.statSync(destDb).size,
    imageFileCount: countFilesRecursive(destImages),
    pdfFileCount: countFilesRecursive(destPdfs),
  };
}
