import { app, BrowserWindow, ipcMain, Menu, dialog, protocol, net, shell } from 'electron';
import path from 'path';
import fs from 'fs';
import { pathToFileURL } from 'url';
import serve from 'electron-serve';
import {
  loadAppConfig,
  resolveDataDir,
  resolveSafeDataPath,
  saveAppConfig,
} from './config';
import { openDatabase, type DB } from './db/connection';
import {
  getSchool,
  getSchoolProgress,
  getStudentSummary,
  listPayments,
  listSchools,
  listStudents,
  updateSchool,
  type PaymentFilter,
} from './db/repo';
import { hasServiceKey, saveServiceKey, VertexOcrClient } from './ocr/vertex';
import { createBackup, listBackups, restoreBackup } from './services/backup';
import { exportSchoolExcelToFile } from './services/excelExport';
import { ingestPaymentPage, reconcilePendingPayments, savePdfToDataDir } from './services/ingest';
import {
  approvePayment,
  bulkApproveAutoMatches,
  deletePendingPayment,
  deletePendingPayments,
  getReviewSummary,
  holdPayment,
  ignorePayment,
  listReviewItems,
  searchStudents,
} from './services/review';
import { importRosterFile, type ImportResult } from './services/rosterImport';
import {
  deleteSchoolTemplate,
  getSchoolTemplate,
  listSchoolTemplates,
  saveSchoolTemplate,
} from './services/template';
import { todayYmd } from '../src/shared/dateParse';
import type {
  AppConfig,
  ApprovePaymentInput,
  ExcelExportColumn,
  IngestPageInput,
  PaymentStatus,
  School,
} from '../src/shared/types';
import type { SchoolLayoutTemplate } from '../src/shared/template';

// --- app-data:// カスタムプロトコルの特権登録（app.whenReady より前に必須） ---
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app-data',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const isDev = !app.isPackaged;
const appConfigPath = path.join(app.getPath('userData'), 'app-config.json');
const userDataKeyPath = path.join(app.getPath('userData'), 'service-account.json');
const bundledKeyPath = isDev
  ? path.join(process.cwd(), 'service-account.json')
  : path.join(process.resourcesPath, 'service-account.json');

const keyPaths = { userDataKeyPath, bundledKeyPath };
const ocrClient = new VertexOcrClient(keyPaths);

// dist/electron/main.js から見たプロジェクト直下の out/
const loadURL = serve({ directory: path.join(__dirname, '../../out') });

let mainWindow: BrowserWindow | null = null;
let db: DB | null = null;
let activeDataDir = '';

function getCurrentDataDir(): string {
  const cfg = loadAppConfig(appConfigPath);
  return resolveDataDir(cfg, {
    isPackaged: app.isPackaged,
    userDataDir: app.getPath('userData'),
    portableExecutableDir: process.env.PORTABLE_EXECUTABLE_DIR,
    cwd: process.cwd(),
  });
}

function closeDb(): void {
  if (db) {
    try {
      db.close();
    } catch {
      // ignore
    }
    db = null;
  }
}

function getDb(): DB {
  const targetDir = getCurrentDataDir();
  if (db && activeDataDir === targetDir) return db;
  closeDb();
  activeDataDir = targetDir;
  db = openDatabase(path.join(targetDir, 'ocr.db'));
  return db;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:3000');
    mainWindow.webContents.openDevTools();
  } else {
    loadURL(mainWindow);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin'
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'ファイル',
      submenu: [
        {
          label: 'PDFを開く（複数選択可）',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            if (!mainWindow) return;
            const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
              properties: ['openFile', 'multiSelections'],
              filters: [{ name: 'PDF Files', extensions: ['pdf'] }],
            });
            if (!canceled && filePaths.length > 0) {
              try {
                const files = filePaths.map((fp) => ({
                  name: path.basename(fp),
                  content: fs.readFileSync(fp),
                }));
                mainWindow.webContents.send('open-files', files);
              } catch (e) {
                console.error('Failed to read file', e);
              }
            }
          },
        },
        ...(process.platform === 'darwin'
          ? []
          : [{ type: 'separator' as const }, { role: 'quit' as const }]),
      ],
    },
    { role: 'editMenu' },
    {
      label: '表示',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(() => {
  // DB初期化
  getDb();

  // app-data://local/<relative-path> を dataDir 配下に限定して配信
  protocol.handle('app-data', (request) => {
    try {
      const u = new URL(request.url);
      // app-data://local/images/... または app-data:///images/... の両方を受け付ける
      const rawPath = decodeURIComponent(u.pathname).replace(/^\/+/u, '');
      const full = resolveSafeDataPath(getCurrentDataDir(), rawPath);
      if (!full || !fs.existsSync(full)) {
        return new Response('Not Found', { status: 404 });
      }
      return net.fetch(pathToFileURL(full).toString());
    } catch {
      return new Response('Bad Request', { status: 400 });
    }
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  closeDb();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// ==================================================================
// IPC Handlers: 認証・設定（Ver1互換 + Ver2拡張）
// ==================================================================

ipcMain.handle('save-service-key', async (_event, jsonText: string) => {
  const res = saveServiceKey(userDataKeyPath, jsonText);
  if (res.success) ocrClient.initialize();
  return res;
});

ipcMain.handle('check-service-key', async () => hasServiceKey(keyPaths));

ipcMain.handle('get-model-name', async () => loadAppConfig(appConfigPath).modelName);

ipcMain.handle('save-model-name', async (_event, modelName: string) => {
  if (!modelName || modelName.trim() === '') {
    return { success: false, error: 'モデル名を入力してください。' };
  }
  saveAppConfig(appConfigPath, { modelName: modelName.trim() });
  ocrClient.initialize();
  return { success: true };
});

ipcMain.handle('config:get', async () => {
  const config = loadAppConfig(appConfigPath);
  return {
    config,
    resolvedDataDir: getCurrentDataDir(),
    hasServiceKey: hasServiceKey(keyPaths),
  };
});

ipcMain.handle('config:update', async (_event, patch: Partial<AppConfig>) => {
  const updated = saveAppConfig(appConfigPath, patch);
  // データフォルダが変わった場合はDBを再接続
  getDb();
  return {
    config: updated,
    resolvedDataDir: getCurrentDataDir(),
  };
});

ipcMain.handle('config:select-data-dir', async () => {
  if (!mainWindow) return { canceled: true };
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory', 'createDirectory'],
    title: 'データ保存先フォルダを選択',
  });
  if (res.canceled || res.filePaths.length === 0) return { canceled: true };
  const selected = res.filePaths[0];
  const updated = saveAppConfig(appConfigPath, { dataDir: selected });
  getDb();
  return { canceled: false, config: updated, resolvedDataDir: getCurrentDataDir() };
});

// ==================================================================
// IPC Handlers: OCR・取込パイプライン（Phase 2）
// ==================================================================

ipcMain.handle('analyze-image', async (_event, imageBase64: string, layoutHint?: string | null) => {
  const config = loadAppConfig(appConfigPath);
  return ocrClient.analyzeImage(imageBase64, config.modelName, layoutHint);
});

ipcMain.handle(
  'ingest:save-pdf',
  async (_event, payload: { fileName: string; bytes: Uint8Array; fiscalYear?: number }) => {
    const cfg = loadAppConfig(appConfigPath);
    const fy = payload.fiscalYear ?? cfg.fiscalYear;
    const pdfPath = savePdfToDataDir(getCurrentDataDir(), fy, payload.fileName, payload.bytes);
    return { pdfPath };
  },
);

ipcMain.handle('ingest:page', async (_event, input: IngestPageInput) => {
  const cfg = loadAppConfig(appConfigPath);
  const fy = input.fiscalYear ?? cfg.fiscalYear;
  return ingestPaymentPage(getDb(), getCurrentDataDir(), { ...input, fiscalYear: fy });
});

// ==================================================================
// IPC Handlers: 学校・名簿・入金データの基本参照（Phase 2〜3連携用）
// ==================================================================

ipcMain.handle('schools:list', async () => listSchools(getDb()));

ipcMain.handle('payments:list', async (_event, filter?: Partial<PaymentFilter>) => {
  const cfg = loadAppConfig(appConfigPath);
  return listPayments(getDb(), {
    fiscal_year: filter?.fiscal_year ?? cfg.fiscalYear,
    statuses: filter?.statuses,
    school_id: filter?.school_id,
    student_id: filter?.student_id,
    created_date: filter?.created_date,
  });
});

ipcMain.handle(
  'roster:import-files',
  async (_event, payload?: { filePaths?: string[]; fiscalYear?: number; defaultAmount?: number | null }) => {
    const cfg = loadAppConfig(appConfigPath);
    const fy = payload?.fiscalYear ?? cfg.fiscalYear;
    let filePaths = payload?.filePaths;
    if (!filePaths || filePaths.length === 0) {
      if (!mainWindow) return { canceled: true, results: [] as ImportResult[], errors: [] as string[] };
      const res = await dialog.showOpenDialog(mainWindow, {
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Excel Files', extensions: ['xlsx', 'xls'] }],
        title: '名簿Excelファイルを選択（複数選択可）',
      });
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true, results: [] as ImportResult[], errors: [] as string[] };
      }
      filePaths = res.filePaths;
    }

    const results: ImportResult[] = [];
    const errors: string[] = [];
    for (const fp of filePaths) {
      try {
        results.push(
          importRosterFile(getDb(), fp, {
            fiscalYear: fy,
            defaultAmount: payload?.defaultAmount ?? null,
          }),
        );
      } catch (e: unknown) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }
    const reconciled =
      results.length > 0
        ? reconcilePendingPayments(getDb(), getCurrentDataDir(), fy)
        : { updatedCount: 0, schoolsCreated: 0, autoMatchedCount: 0 };
    return { canceled: false, results, errors, reconciled };
  },
);

// ==================================================================
// IPC Handlers: 検品・台帳・学校マスタ編集（Phase 3）
// ==================================================================

ipcMain.handle('review:reconcile', async (_event, fiscalYear?: number) => {
  const cfg = loadAppConfig(appConfigPath);
  return reconcilePendingPayments(getDb(), getCurrentDataDir(), fiscalYear ?? cfg.fiscalYear);
});

ipcMain.handle(
  'review:list',
  async (_event, filter?: { fiscal_year?: number; statuses?: PaymentStatus[]; school_id?: number | null }) => {
    const cfg = loadAppConfig(appConfigPath);
    return listReviewItems(getDb(), {
      fiscal_year: filter?.fiscal_year ?? cfg.fiscalYear,
      statuses: filter?.statuses,
      school_id: filter?.school_id,
    });
  },
);

ipcMain.handle('review:summary', async (_event, fiscalYear?: number) => {
  const cfg = loadAppConfig(appConfigPath);
  return getReviewSummary(getDb(), fiscalYear ?? cfg.fiscalYear);
});

ipcMain.handle('review:approve', async (_event, input: ApprovePaymentInput) => {
  return approvePayment(getDb(), getCurrentDataDir(), input);
});

ipcMain.handle('review:bulk-approve', async (_event, payload?: { fiscalYear?: number; paymentIds?: number[] }) => {
  const cfg = loadAppConfig(appConfigPath);
  return bulkApproveAutoMatches(getDb(), payload?.fiscalYear ?? cfg.fiscalYear, payload?.paymentIds);
});

ipcMain.handle(
  'review:hold',
  async (_event, input: ApprovePaymentInput & { reviewReason?: string | null }) => {
    return holdPayment(getDb(), getCurrentDataDir(), input);
  },
);

ipcMain.handle('review:ignore', async (_event, payload: { paymentId: number; memo?: string | null }) => {
  ignorePayment(getDb(), payload.paymentId, payload.memo);
  return { success: true };
});

ipcMain.handle('review:delete', async (_event, payload: { paymentId: number }) => {
  return deletePendingPayment(getDb(), getCurrentDataDir(), payload.paymentId);
});

ipcMain.handle('review:bulk-delete', async (_event, payload: { paymentIds: number[] }) => {
  return deletePendingPayments(getDb(), getCurrentDataDir(), payload.paymentIds);
});

ipcMain.handle(
  'students:search',
  async (_event, payload: { schoolId: number; query: string; fiscalYear?: number; limit?: number }) => {
    const cfg = loadAppConfig(appConfigPath);
    return searchStudents(getDb(), payload.fiscalYear ?? cfg.fiscalYear, payload.schoolId, payload.query, payload.limit);
  },
);

ipcMain.handle('students:list', async (_event, payload: { schoolId: number; fiscalYear?: number }) => {
  const cfg = loadAppConfig(appConfigPath);
  return listStudents(getDb(), payload.fiscalYear ?? cfg.fiscalYear, payload.schoolId);
});

ipcMain.handle('ledger:schools', async (_event, fiscalYear?: number) => {
  const cfg = loadAppConfig(appConfigPath);
  return getSchoolProgress(getDb(), fiscalYear ?? cfg.fiscalYear);
});

ipcMain.handle('ledger:school-detail', async (_event, payload: { schoolId: number; fiscalYear?: number }) => {
  const cfg = loadAppConfig(appConfigPath);
  const fy = payload.fiscalYear ?? cfg.fiscalYear;
  const school = getSchool(getDb(), payload.schoolId) ?? null;
  const summary = getStudentSummary(getDb(), fy, payload.schoolId);
  const payments = listReviewItems(getDb(), { fiscal_year: fy, school_id: payload.schoolId });
  return { school, summary, payments };
});

ipcMain.handle(
  'schools:update',
  async (_event, payload: { id: number; patch: Partial<Omit<School, 'id' | 'created_at'>> }) => {
    updateSchool(getDb(), payload.id, payload.patch);
    return getSchool(getDb(), payload.id) ?? null;
  },
);

ipcMain.handle('pdf:read-bytes', async (_event, relPath: string) => {
  const full = resolveSafeDataPath(getCurrentDataDir(), relPath);
  if (!full || !fs.existsSync(full)) return null;
  return new Uint8Array(fs.readFileSync(full));
});

// ==================================================================
// IPC Handlers: Excelシート出力・バックアップ（Phase 4）
// ==================================================================

ipcMain.handle(
  'excel:export-school',
  async (
    _event,
    payload: { schoolId: number; fiscalYear?: number; outputPath?: string; columns?: ExcelExportColumn[] },
  ) => {
    const cfg = loadAppConfig(appConfigPath);
    const fy = payload.fiscalYear ?? cfg.fiscalYear;
    const currentDb = getDb();
    const school = getSchool(currentDb, payload.schoolId);
    if (!school) {
      throw new Error(`学校 ID=${payload.schoolId} が見つかりません`);
    }

    let targetPath = payload.outputPath;
    if (!targetPath) {
      if (!mainWindow) return { canceled: true };
      const safeSchoolName = school.name.replace(/[<>:"/\\|?*]/gu, '_');
      const defaultName = `${fy}年度_${safeSchoolName}_入金台帳_${todayYmd().replace(/-/gu, '')}.xlsx`;
      const res = await dialog.showSaveDialog(mainWindow, {
        title: 'Excelシートを保存',
        defaultPath: defaultName,
        filters: [{ name: 'Excel ブック (*.xlsx)', extensions: ['xlsx'] }],
      });
      if (res.canceled || !res.filePath) {
        return { canceled: true };
      }
      targetPath = res.filePath;
    }

    const exported = await exportSchoolExcelToFile(
      currentDb,
      fy,
      payload.schoolId,
      payload.columns ?? [],
      targetPath,
    );
    return { canceled: false, ...exported };
  },
);

ipcMain.handle('backup:create', async () => {
  return createBackup(getDb(), getCurrentDataDir());
});

ipcMain.handle('backup:list', async () => {
  return listBackups(getCurrentDataDir());
});

ipcMain.handle('backup:restore', async (_event, payload?: { backupDir?: string }) => {
  let targetDir = payload?.backupDir;
  if (!targetDir) {
    if (!mainWindow) return { canceled: true };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: '復元するバックアップフォルダを選択',
      defaultPath: path.join(getCurrentDataDir(), 'backups'),
      properties: ['openDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) {
      return { canceled: true };
    }
    targetDir = res.filePaths[0];
  }

  const result = restoreBackup(targetDir, getCurrentDataDir(), {
    beforeReplace: closeDb,
    afterReplace: () => {
      getDb();
    },
  });
  return { canceled: false, ...result };
});

ipcMain.handle('shell:show-in-folder', async (_event, fullPath: string) => {
  if (fullPath) {
    shell.showItemInFolder(path.resolve(fullPath));
  }
});

// ==================================================================
// IPC Handlers: 学校別振込用紙レイアウトテンプレート
// ==================================================================

ipcMain.handle('templates:list', async () => listSchoolTemplates(getDb()));

ipcMain.handle('templates:get', async (_event, schoolId: number) => getSchoolTemplate(getDb(), schoolId));

ipcMain.handle(
  'templates:save',
  async (
    _event,
    payload: {
      schoolId: number;
      layout: Partial<SchoolLayoutTemplate>;
      ocrHint?: string | null;
      sampleImageDataUrl?: string | null;
    },
  ) => saveSchoolTemplate(getDb(), getCurrentDataDir(), payload),
);

ipcMain.handle('templates:delete', async (_event, schoolId: number) => {
  deleteSchoolTemplate(getDb(), getCurrentDataDir(), schoolId);
  return { success: true };
});

ipcMain.handle('templates:detect', async (_event, imageBase64: string) => {
  const cfg = loadAppConfig(appConfigPath);
  return ocrClient.detectSlipLayout(imageBase64, cfg.modelName);
});
