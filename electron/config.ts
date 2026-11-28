/**
 * アプリ設定（app-config.json）とデータフォルダのパス解決
 */
import fs from 'fs';
import path from 'path';
import type { AppConfig, ExcelExtraColumn } from '../src/shared/types';
import { fiscalYearOf, todayYmd } from '../src/shared/dateParse';

export const DEFAULT_MODEL_NAME = 'gemini-2.5-flash';

const VALID_EXTRA_COLUMNS: ReadonlySet<string> = new Set<ExcelExtraColumn>([
  'kana',
  'class_name',
  'payment_count',
  'student_memo',
  'ocr_name',
  'ocr_billed_amount',
]);

export function defaultAppConfig(): AppConfig {
  return {
    modelName: DEFAULT_MODEL_NAME,
    dataDir: '',
    fiscalYear: fiscalYearOf(todayYmd()),
    excelExtraColumns: [],
  };
}

/** 設定ファイル（app-config.json）を読み込む */
export function loadAppConfig(configFilePath: string): AppConfig {
  const defaults = defaultAppConfig();
  try {
    if (fs.existsSync(configFilePath)) {
      const raw = fs.readFileSync(configFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AppConfig>;
      const modelName =
        typeof parsed.modelName === 'string' && parsed.modelName.trim()
          ? parsed.modelName.trim()
          : defaults.modelName;
      const dataDir = typeof parsed.dataDir === 'string' ? parsed.dataDir.trim() : defaults.dataDir;
      const fiscalYear =
        typeof parsed.fiscalYear === 'number' && Number.isInteger(parsed.fiscalYear) && parsed.fiscalYear >= 2000 && parsed.fiscalYear <= 2100
          ? parsed.fiscalYear
          : defaults.fiscalYear;
      const excelExtraColumns = Array.isArray(parsed.excelExtraColumns)
        ? (parsed.excelExtraColumns.filter((c): c is ExcelExtraColumn => typeof c === 'string' && VALID_EXTRA_COLUMNS.has(c)))
        : defaults.excelExtraColumns;
      return { modelName, dataDir, fiscalYear, excelExtraColumns };
    }
  } catch (e) {
    console.warn('Failed to load app-config.json, using defaults:', e);
  }
  return defaults;
}

/** 設定ファイルに部分更新を保存して更新後の設定を返す */
export function saveAppConfig(configFilePath: string, patch: Partial<AppConfig>): AppConfig {
  const current = loadAppConfig(configFilePath);
  const merged: AppConfig = {
    modelName:
      typeof patch.modelName === 'string' && patch.modelName.trim()
        ? patch.modelName.trim()
        : current.modelName,
    dataDir: typeof patch.dataDir === 'string' ? patch.dataDir.trim() : current.dataDir,
    fiscalYear:
      typeof patch.fiscalYear === 'number' && Number.isInteger(patch.fiscalYear)
        ? patch.fiscalYear
        : current.fiscalYear,
    excelExtraColumns: Array.isArray(patch.excelExtraColumns)
      ? patch.excelExtraColumns.filter((c): c is ExcelExtraColumn => VALID_EXTRA_COLUMNS.has(c))
      : current.excelExtraColumns,
  };
  fs.mkdirSync(path.dirname(configFilePath), { recursive: true });
  fs.writeFileSync(configFilePath, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

/**
 * 既定のデータフォルダを決定する。
 * - portable exe: PORTABLE_EXECUTABLE_DIR/data
 * - 開発時: process.cwd()/data
 * - その他パッケージ版: userDataDir/data
 */
export function resolveDefaultDataDir(opts: {
  isPackaged: boolean;
  userDataDir: string;
  portableExecutableDir?: string;
  cwd?: string;
}): string {
  if (opts.portableExecutableDir) {
    return path.join(opts.portableExecutableDir, 'data');
  }
  if (!opts.isPackaged) {
    return path.join(opts.cwd ?? process.cwd(), 'data');
  }
  return path.join(opts.userDataDir, 'data');
}

/** 設定値と実行環境から実際に使用するデータフォルダを解決する */
export function resolveDataDir(
  config: AppConfig,
  env: { isPackaged: boolean; userDataDir: string; portableExecutableDir?: string; cwd?: string },
): string {
  const dir = config.dataDir ? path.resolve(config.dataDir) : resolveDefaultDataDir(env);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * dataDir 配下の相対パスを安全に絶対パスへ変換する（パストラバーサル防止）。
 * dataDir の外を指す場合は null を返す。
 */
export function resolveSafeDataPath(dataDir: string, relPath: string): string | null {
  const normalizedRel = relPath.replace(/^\/+/u, '').replace(/\\/gu, '/');
  if (!normalizedRel) return null;
  const base = path.resolve(dataDir);
  const full = path.resolve(base, normalizedRel);
  const rel = path.relative(base, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return full;
}

/** OSに依存しないスラッシュ区切りの相対パスに変換する */
export function toPosixRelPath(dataDir: string, fullPath: string): string {
  return path.relative(path.resolve(dataDir), path.resolve(fullPath)).split(path.sep).join('/');
}
