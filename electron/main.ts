import { app, BrowserWindow, ipcMain, Menu, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import serve from 'electron-serve';

// --- アプリ設定ファイル (app-config.json) ---
const appConfigPath = path.join(app.getPath('userData'), 'app-config.json');

interface AppConfig {
    modelName: string;
}

const DEFAULT_MODEL_NAME = 'gemini-2.5-flash';

const loadAppConfig = (): AppConfig => {
    try {
        if (fs.existsSync(appConfigPath)) {
            const raw = fs.readFileSync(appConfigPath, 'utf8');
            const config = JSON.parse(raw);
            return {
                modelName: config.modelName || DEFAULT_MODEL_NAME,
            };
        }
    } catch (e) {
        console.warn('Failed to load app-config.json, using defaults:', e);
    }
    return { modelName: DEFAULT_MODEL_NAME };
};

const saveAppConfig = (config: Partial<AppConfig>) => {
    try {
        const current = loadAppConfig();
        const merged = { ...current, ...config };
        fs.writeFileSync(appConfigPath, JSON.stringify(merged, null, 2), 'utf8');
        console.log('App config saved:', merged);
    } catch (e) {
        console.error('Failed to save app-config.json:', e);
    }
};

let mainWindow: BrowserWindow | null;

// Setup loadURL for production using electron-serve
// dist/electron/main.js から見たプロジェクト直下の out/
const loadURL = serve({ directory: path.join(__dirname, '../../out') });

// --- サービスアカウントキーのパス解決 ---
const isDev = !app.isPackaged;

// ユーザーがアップロードしたキーの保存先（userData は OS の安全な領域）
const userDataKeyPath = path.join(app.getPath('userData'), 'service-account.json');

// 同梱されたデフォルトのキーパス（開発時: プロジェクトルート / 本番時: resources）
const bundledKeyPath = isDev
    ? path.join(process.cwd(), 'service-account.json')
    : path.join(process.resourcesPath, 'service-account.json');

// 優先順位: ユーザーアップロード済み > 同梱のデフォルト
const resolveKeyFilePath = (): string | null => {
    if (fs.existsSync(userDataKeyPath)) {
        console.log('Using user-uploaded service key:', userDataKeyPath);
        return userDataKeyPath;
    }
    if (fs.existsSync(bundledKeyPath)) {
        console.log('Using bundled service key:', bundledKeyPath);
        return bundledKeyPath;
    }
    console.warn('No service-account.json found.');
    return null;
};

// --- Vertex AI の遅延初期化 ---
let aiClient: any = null;

const initializeVertexAI = () => {
    const keyFilePath = resolveKeyFilePath();
    if (!keyFilePath) {
        console.error('Cannot initialize Vertex AI: no service-account.json found.');
        return;
    }

    try {
        const keyFileContent = JSON.parse(fs.readFileSync(keyFilePath, 'utf8'));
        const projectId = keyFileContent.project_id;

        process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFilePath;

        aiClient = new GoogleGenAI({ vertexai: true, project: projectId, location: 'global' });
        
        const config = loadAppConfig();
        console.log('Using model:', config.modelName);

        console.log('Vertex AI initialized successfully.');
    } catch (e) {
        console.error('Failed to initialize Vertex AI:', e);
    }
};

// 起動時にVertex AIを初期化
initializeVertexAI();

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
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
        {
            label: 'ファイル',
            submenu: [
                {
                    label: 'PDFを開く',
                    accelerator: 'CmdOrCtrl+O',
                    click: async () => {
                        if (!mainWindow) return;
                        const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
                            properties: ['openFile'],
                            filters: [{ name: 'PDF Files', extensions: ['pdf'] }],
                        });
                        if (!canceled && filePaths.length > 0) {
                            try {
                                const filePath = filePaths[0];
                                const fileContent = fs.readFileSync(filePath);
                                mainWindow.webContents.send('open-file', {
                                    name: path.basename(filePath),
                                    content: fileContent
                                });
                            } catch (e) {
                                console.error('Failed to read file', e);
                            }
                        }
                    }
                },
                { type: 'separator' },
                { role: 'quit' }
            ]
        },
        {
            label: '表示',
            submenu: [
                { role: 'reload' },
                { role: 'forceReload' },
                { role: 'toggleDevTools' },
            ]
        }
    ];

    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
}

app.whenReady().then(() => {
    createWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

// --- IPC Handlers ---

// サービスアカウントキーの保存
ipcMain.handle('save-service-key', async (_event, jsonText: string) => {
    try {
        // JSONとして有効か検証
        const parsed = JSON.parse(jsonText);
        if (!parsed.project_id || !parsed.private_key) {
            return { success: false, error: 'service-account.json の形式が正しくありません。project_id と private_key が必要です。' };
        }
        fs.writeFileSync(userDataKeyPath, jsonText, 'utf8');
        console.log('Service key saved to:', userDataKeyPath);
        return { success: true };
    } catch (e: any) {
        console.error('Failed to save service key:', e);
        return { success: false, error: e.message };
    }
});

// サービスアカウントキーの存在確認
ipcMain.handle('check-service-key', async () => {
    return fs.existsSync(userDataKeyPath) || fs.existsSync(bundledKeyPath);
});

// モデル名の取得
ipcMain.handle('get-model-name', async () => {
    const config = loadAppConfig();
    return config.modelName;
});

// モデル名の保存
ipcMain.handle('save-model-name', async (_event, modelName: string) => {
    try {
        if (!modelName || modelName.trim() === '') {
            return { success: false, error: 'モデル名を入力してください。' };
        }
        saveAppConfig({ modelName: modelName.trim() });
        // Vertex AI を再初期化して新しいモデルを反映
        initializeVertexAI();
        return { success: true };
    } catch (e: any) {
        console.error('Failed to save model name:', e);
        return { success: false, error: e.message };
    }
});

// Vertex AI OCR Handler
ipcMain.handle('analyze-image', async (event, imageBase64: string) => {
    try {
        if (!aiClient) {
            throw new Error('Vertex AIが初期化されていません。設定画面からAPIキー（service-account.json）を登録してください。');
        }

        if (!imageBase64) {
            throw new Error('No image provided');
        }

        const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');
        
        const config = loadAppConfig();
        const modelName = config.modelName;

        const response = await aiClient.models.generateContent({
            model: modelName,
            contents: [
                {
                    role: 'user',
                    parts: [
                        { text: "この画像の振り込み内容を解析してください。" },
                        {
                            inlineData: {
                                mimeType: 'image/png',
                                data: base64Data
                            }
                        }
                    ],
                },
            ],
            config: {
                responseMimeType: 'application/json',
                systemInstruction: `あなたは学校の集金管理を行う経理担当者です。
手書きの払込取扱票（振り込み証明書）の画像から、以下の5項目を正確に読み取り、JSON配列形式で出力してください。

■ 抽出項目と読み取り箇所:

1. schoolName: 学校名。
   - 用紙の宛先欄、角印、書類タイトルなどの文脈から判断すること。

2. className: クラス・組名。
   - 「○年○組」「○-○」などの表記から判断すること。
   - 読み取れない場合は空文字列を出力すること。

3. name: 児童/生徒の氏名。
   - 依頼人欄や通信欄に手書きされた名前を読み取ること。

4. transferAmount (請求額): 
   - 【読み取り箇所】用紙の中央付近にある「金額」欄に手書きまたは印字されている数値。
   - これは学校が児童に請求した本来の金額です。

5. actualPaidAmount (入金額): 
   - 【読み取り箇所】用紙右下に金融機関が印字した機械文字の数字列（例: 00000010000 のような形式）。
   - 決して用紙の右側にある手書きの「払込金額」を読み取らないでください。金融機関が処理後に印字した数字が実際の入金額です。

■ 重要な注意事項:
- 請求額（transferAmount）と入金額（actualPaidAmount）は、異なる数値（過不足など）になることが多々あります。
- actualPaidAmount には、用紙右下に印字された金融機関の処理印字（機械文字の数字列）を最優先で読み取ってください。手書きの金額は絶対に参照しないでください。
- 決して一方の値をもう一方にコピーしたり、推測で補ったりしないでください。
- 必ず上記で指定した【別々の場所】からそれぞれ独立して数値を読み取ってください。
- 読み取れない場合は 0 ではなく null を出力してください。

■ 出力フォーマット:
[
  {
    "schoolName": "string",
    "className": "string",
    "name": "string",
    "transferAmount": number | null,
    "actualPaidAmount": number | null
  }
]`
            }
        });

        const text = response.text;

        if (!text) {
            throw new Error('Empty response from Gemini');
        }

        console.log('Gemini Raw Result:', text);

        try {
            return JSON.parse(text);
        } catch (parseError) {
            console.error('JSON Parse Error:', parseError);
            return { error: '解析結果の形式が正しくありません。', rawText: text };
        }

    } catch (error: any) {
        console.error('Vertex AI Error:', error);
        return { error: error.message || 'Internal Server Error' };
    }
});
