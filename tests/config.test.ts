import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL_NAME,
  loadAppConfig,
  resolveDefaultDataDir,
  resolveSafeDataPath,
  saveAppConfig,
  toPosixRelPath,
} from '../electron/config';

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-cfg-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

describe('config', () => {
  it('設定ファイル未作成時はデフォルト値を返す', () => {
    const dir = makeTmpDir();
    const cfg = loadAppConfig(path.join(dir, 'app-config.json'));
    expect(cfg.modelName).toBe(DEFAULT_MODEL_NAME);
    expect(cfg.dataDir).toBe('');
    expect(cfg.excelExtraColumns).toEqual([]);
  });

  it('部分更新を保存して再読込できる', () => {
    const dir = makeTmpDir();
    const file = path.join(dir, 'app-config.json');
    saveAppConfig(file, { fiscalYear: 2026, excelExtraColumns: ['kana', 'payment_count'] });
    const cfg = loadAppConfig(file);
    expect(cfg.fiscalYear).toBe(2026);
    expect(cfg.excelExtraColumns).toEqual(['kana', 'payment_count']);
    expect(cfg.modelName).toBe(DEFAULT_MODEL_NAME);
  });

  it('既定データフォルダは portable > dev > packaged の優先順で解決する', () => {
    expect(
      resolveDefaultDataDir({
        isPackaged: true,
        userDataDir: '/user',
        portableExecutableDir: '/portable',
        cwd: '/cwd',
      }),
    ).toBe(path.join('/portable', 'data'));

    expect(
      resolveDefaultDataDir({
        isPackaged: false,
        userDataDir: '/user',
        cwd: '/cwd',
      }),
    ).toBe(path.join('/cwd', 'data'));

    expect(
      resolveDefaultDataDir({
        isPackaged: true,
        userDataDir: '/user',
        cwd: '/cwd',
      }),
    ).toBe(path.join('/user', 'data'));
  });

  it('resolveSafeDataPath はパストラバーサルを拒否する', () => {
    const base = makeTmpDir();
    const ok = resolveSafeDataPath(base, 'images/2026/S001/1_name.jpg');
    expect(ok).toBe(path.join(base, 'images', '2026', 'S001', '1_name.jpg'));
    expect(resolveSafeDataPath(base, '../secret.txt')).toBeNull();
    expect(resolveSafeDataPath(base, 'images/../../secret.txt')).toBeNull();
    expect(resolveSafeDataPath(base, '')).toBeNull();
  });

  it('toPosixRelPath はスラッシュ区切りの相対パスを返す', () => {
    const base = makeTmpDir();
    const full = path.join(base, 'images', '2026', 'S001', '1_name.jpg');
    expect(toPosixRelPath(base, full)).toBe('images/2026/S001/1_name.jpg');
  });
});
