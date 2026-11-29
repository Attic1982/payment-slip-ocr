/**
 * Vertex AI (Gemini) による振込伝票 OCR 解析
 *
 * Ver1.x のプロンプト・認証ロジックを流用しつつ、
 * Ver2.0 で必要な「振込日 (paymentDate)」の抽出を追加している。
 */
import fs from 'fs';
import { GoogleGenAI } from '@google/genai';
import type { OcrPageItem } from '../../src/shared/types';
import { parseAmount } from '../../src/shared/normalize';
import {
  buildLayoutOcrHint,
  DEFAULT_LAYOUT_TEMPLATE,
  mergeWithDefaultTemplate,
  type SchoolLayoutTemplate,
  type TemplateRect,
} from '../../src/shared/template';

export interface VertexKeyPaths {
  userDataKeyPath: string;
  bundledKeyPath: string;
}

export const OCR_SYSTEM_INSTRUCTION = `あなたは学校の集金管理を行う経理担当者です。
手書きの払込取扱票（振り込み証明書）の画像から、以下の6項目を正確に読み取り、JSON配列形式で出力してください。

■ 抽出項目と読み取り箇所:

1. schoolName: 学校名。
   - 用紙内に「[ ○○中学校 ]」「[ ○○小学校 ]」などの形式で印刷されている学校名（角括弧 [ ] などの記号は除いた学校名本体）を最優先で正確に読み取ること。
   - 宛先欄、角印、書類タイトルなどの文脈からも補助的に判断すること。

2. className: クラス・組名。
   - 「○年○組」「○-○」「ひまわり学級」などの表記から判断すること。
   - 読み取れない場合は空文字列を出力すること。

3. name: 児童/生徒の氏名。
   - 依頼人欄や通信欄に手書きされた名前を読み取ること。

4. transferAmount (請求額):
   - 【読み取り箇所】用紙の中央付近にある「金額」欄に手書きまたは印字されている数値。
   - これは学校が児童に請求した本来の金額です。

5. actualPaidAmount (入金額):
   - 【読み取り箇所】用紙右下に金融機関が印字した機械文字の数字列（例: 00000010000 のような形式）。
   - 決して用紙の右側にある手書きの「払込金額」を読み取らないでください。金融機関が処理後に印字した数字が実際の入金額です。

6. paymentDate (振込日):
   - 【読み取り箇所】用紙右側（縦の切り取り点線の右側にある受領証・通知票エリア）に印字されている「取扱年月日」の欄（例: "令和 7年11月18日"）。
   - 決して用紙中央下部の丸い経理印・日附印（例: "経理 7.11.19"）や、「お支払期限」（例: "11/29"）を読み取らないでください。
   - 和暦（例: "令和 7年11月18日", "R7.11.18"）や西暦（例: "2026/11/18"）など、取扱年月日の欄に記載されている日付表記をそのまま文字列で出力すること。
   - 読み取れない・記載が無い場合は null を出力すること。

■ 重要な注意事項:
- 請求額（transferAmount）と入金額（actualPaidAmount）は、異なる数値（過不足など）になることが多々あります。
- actualPaidAmount には、用紙右下に印字された金融機関の処理印字（機械文字の数字列）を最優先で読み取ってください。手書きの金額は絶対に参照しないでください。
- 決して一方の値をもう一方にコピーしたり、推測で補ったりしないでください。
- 必ず上記で指定した【別々の場所】からそれぞれ独立して数値を読み取ってください。
- 数値が読み取れない場合は 0 ではなく null を出力してください。

■ 出力フォーマット:
[
  {
    "schoolName": "string",
    "className": "string",
    "name": "string",
    "transferAmount": number | null,
    "actualPaidAmount": number | null,
    "paymentDate": "string | null"
  }
]`;

/** 優先順位: ユーザーアップロード済み > 同梱のデフォルト */
export function resolveServiceKeyPath(paths: VertexKeyPaths): string | null {
  if (fs.existsSync(paths.userDataKeyPath)) return paths.userDataKeyPath;
  if (fs.existsSync(paths.bundledKeyPath)) return paths.bundledKeyPath;
  return null;
}

export function hasServiceKey(paths: VertexKeyPaths): boolean {
  return resolveServiceKeyPath(paths) !== null;
}

/** サービスアカウントJSONを検証して保存する */
export function saveServiceKey(userDataKeyPath: string, jsonText: string): { success: boolean; error?: string } {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (!parsed.project_id || !parsed.private_key) {
      return {
        success: false,
        error: 'service-account.json の形式が正しくありません。project_id と private_key が必要です。',
      };
    }
    fs.writeFileSync(userDataKeyPath, jsonText, 'utf8');
    return { success: true };
  } catch (e: unknown) {
    return { success: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** DataURL から mimeType と base64 本体を分離する */
export function parseDataUrl(imageBase64: string): { mimeType: string; data: string } {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/u.exec(imageBase64);
  if (m) return { mimeType: m[1], data: m[2] };
  return { mimeType: 'image/jpeg', data: imageBase64 };
}

/** Gemini の JSON 応答文字列を OcrPageItem[] に正規化パースする */
export function parseOcrResponseText(text: string): OcrPageItem[] {
  const trimmed = text.trim().replace(/^```json\s*/iu, '').replace(/```$/u, '').trim();
  const parsed = JSON.parse(trimmed) as unknown;
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list
    .filter((x): x is Record<string, unknown> => x !== null && typeof x === 'object')
    .map((item) => ({
      schoolName: typeof item.schoolName === 'string' ? item.schoolName.trim() : '',
      className: typeof item.className === 'string' ? item.className.trim() : '',
      name: typeof item.name === 'string' ? item.name.trim() : '',
      transferAmount: parseAmount(item.transferAmount),
      actualPaidAmount: parseAmount(item.actualPaidAmount),
      paymentDate:
        typeof item.paymentDate === 'string' && item.paymentDate.trim() !== ''
          ? item.paymentDate.trim()
          : null,
    }));
}

const LAYOUT_DETECT_INSTRUCTION = `あなたは日本の払込取扱票（振込用紙）の画像レイアウト解析エキスパートです。
渡されたサンプル画像から、以下の各項目の位置を画像全体に対する 0〜1000 の正規化座標 [ymin, xmin, ymax, xmax]（左上=0,0 / 右下=1000,1000）で特定し、JSONオブジェクトで出力してください。

■ 検出対象キー:
- cropName: 検品表示用に「学校名・組/生徒名・住所欄・依頼人名欄・連絡先電話番号欄」をすべて含む左下の通信欄〜ご依頼人欄全体の枠
- cropAmount1: 上部中央右にある「金額」枠（請求額）
- cropAmount3: 右下の機械印字の数字列（例: 00000008360）
- redactAddress: 「〒郵便番号」と「おところ（住所）」の記入領域全体（上の生徒名や下の依頼人名には被らない範囲）
- redactPhone: 「ご連絡先電話番号」の記入領域（上の依頼人名には被らない範囲）
- redactPayerName: 「おなまえ（依頼人名/保護者名）」の記入領域
- fieldSchool: 学校名が印字されている領域
- fieldClass: クラス・組名の記入欄
- fieldStudentName: 児童・生徒氏名の記入欄
- fieldPaymentDate: 用紙右側エリアにある「取扱年月日」の印字領域

■ 出力フォーマット（JSONオブジェクトのみ）:
{
  "cropName": [ymin, xmin, ymax, xmax],
  "cropAmount1": [ymin, xmin, ymax, xmax],
  "cropAmount3": [ymin, xmin, ymax, xmax],
  "redactAddress": [ymin, xmin, ymax, xmax],
  "redactPhone": [ymin, xmin, ymax, xmax],
  "redactPayerName": [ymin, xmin, ymax, xmax],
  "fieldSchool": [ymin, xmin, ymax, xmax],
  "fieldClass": [ymin, xmin, ymax, xmax],
  "fieldStudentName": [ymin, xmin, ymax, xmax],
  "fieldPaymentDate": [ymin, xmin, ymax, xmax]
}`;

function box1000ToRect(box: unknown): TemplateRect | undefined {
  if (!Array.isArray(box) || box.length !== 4) return undefined;
  const nums = box.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  const [ymin, xmin, ymax, xmax] = nums;
  if (ymax <= ymin || xmax <= xmin) return undefined;
  return {
    x: Number((Math.max(0, xmin) / 1000).toFixed(4)),
    y: Number((Math.max(0, ymin) / 1000).toFixed(4)),
    w: Number((Math.min(1000, xmax - xmin) / 1000).toFixed(4)),
    h: Number((Math.min(1000, ymax - ymin) / 1000).toFixed(4)),
  };
}

/** レイアウト検出JSONを SchoolLayoutTemplate に変換（欠損箇所は標準レイアウトで補完） */
export function parseDetectedLayoutText(text: string): SchoolLayoutTemplate {
  const trimmed = text.trim().replace(/^```json\s*/iu, '').replace(/```$/u, '').trim();
  const raw = JSON.parse(trimmed) as Record<string, unknown>;
  const partial: Partial<SchoolLayoutTemplate> = {
    cropName: box1000ToRect(raw.cropName) ?? DEFAULT_LAYOUT_TEMPLATE.cropName,
    cropAmount1: box1000ToRect(raw.cropAmount1) ?? DEFAULT_LAYOUT_TEMPLATE.cropAmount1,
    cropAmount3: box1000ToRect(raw.cropAmount3) ?? DEFAULT_LAYOUT_TEMPLATE.cropAmount3,
    redactAddress: box1000ToRect(raw.redactAddress) ?? DEFAULT_LAYOUT_TEMPLATE.redactAddress,
    redactPhone: box1000ToRect(raw.redactPhone) ?? DEFAULT_LAYOUT_TEMPLATE.redactPhone,
    redactPayerName: box1000ToRect(raw.redactPayerName) ?? DEFAULT_LAYOUT_TEMPLATE.redactPayerName,
    fieldSchool: box1000ToRect(raw.fieldSchool) ?? DEFAULT_LAYOUT_TEMPLATE.fieldSchool,
    fieldClass: box1000ToRect(raw.fieldClass) ?? DEFAULT_LAYOUT_TEMPLATE.fieldClass,
    fieldStudentName: box1000ToRect(raw.fieldStudentName) ?? DEFAULT_LAYOUT_TEMPLATE.fieldStudentName,
    fieldPaymentDate: box1000ToRect(raw.fieldPaymentDate) ?? DEFAULT_LAYOUT_TEMPLATE.fieldPaymentDate,
  };
  return mergeWithDefaultTemplate(partial);
}

export class VertexOcrClient {
  private aiClient: GoogleGenAI | null = null;
  private readonly keyPaths: VertexKeyPaths;

  constructor(keyPaths: VertexKeyPaths) {
    this.keyPaths = keyPaths;
    this.initialize();
  }

  initialize(): boolean {
    const keyFilePath = resolveServiceKeyPath(this.keyPaths);
    if (!keyFilePath) {
      this.aiClient = null;
      return false;
    }
    try {
      const keyFileContent = JSON.parse(fs.readFileSync(keyFilePath, 'utf8')) as { project_id?: string };
      if (!keyFileContent.project_id) {
        this.aiClient = null;
        return false;
      }
      process.env.GOOGLE_APPLICATION_CREDENTIALS = keyFilePath;
      this.aiClient = new GoogleGenAI({
        vertexai: true,
        project: keyFileContent.project_id,
        location: 'global',
      });
      return true;
    } catch (e) {
      console.error('Failed to initialize Vertex AI:', e);
      this.aiClient = null;
      return false;
    }
  }

  async analyzeImage(
    imageBase64: string,
    modelName: string,
    layoutHint?: string | null,
  ): Promise<OcrPageItem[] | { error: string; rawText?: string }> {
    try {
      if (!this.aiClient) {
        this.initialize();
      }
      if (!this.aiClient) {
        throw new Error(
          'Vertex AIが初期化されていません。設定画面からAPIキー（service-account.json）を登録してください。',
        );
      }
      if (!imageBase64) {
        throw new Error('No image provided');
      }

      const systemInstruction =
        layoutHint && layoutHint.trim()
          ? `${OCR_SYSTEM_INSTRUCTION}\n\n■ この学校専用の用紙レイアウト位置ガイド:\n${layoutHint.trim()}`
          : OCR_SYSTEM_INSTRUCTION;

      const { mimeType, data } = parseDataUrl(imageBase64);
      const response = await this.aiClient.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [
              { text: 'この画像の振り込み内容を解析してください。' },
              { inlineData: { mimeType, data } },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          systemInstruction,
        },
      });

      const text = response.text;
      if (!text) {
        throw new Error('Empty response from Gemini');
      }
      try {
        return parseOcrResponseText(text);
      } catch (parseError) {
        console.error('JSON Parse Error:', parseError);
        return { error: '解析結果の形式が正しくありません。', rawText: text };
      }
    } catch (error: unknown) {
      console.error('Vertex AI Error:', error);
      return { error: error instanceof Error ? error.message : 'Internal Server Error' };
    }
  }

  /** サンプル画像から振込用紙の項目位置を自動検出してテンプレートを返す */
  async detectSlipLayout(
    imageBase64: string,
    modelName: string,
  ): Promise<{ layout: SchoolLayoutTemplate; ocrHint: string } | { error: string }> {
    try {
      if (!this.aiClient) {
        this.initialize();
      }
      if (!this.aiClient) {
        throw new Error(
          'Vertex AIが初期化されていません。設定画面からAPIキー（service-account.json）を登録してください。',
        );
      }
      if (!imageBase64) {
        throw new Error('サンプル画像が指定されていません');
      }

      const { mimeType, data } = parseDataUrl(imageBase64);
      const response = await this.aiClient.models.generateContent({
        model: modelName,
        contents: [
          {
            role: 'user',
            parts: [
              { text: 'この振込用紙サンプルの各項目の座標をJSONで返してください。' },
              { inlineData: { mimeType, data } },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          systemInstruction: LAYOUT_DETECT_INSTRUCTION,
        },
      });

      const text = response.text;
      if (!text) throw new Error('Empty response from Gemini');
      const layout = parseDetectedLayoutText(text);
      return { layout, ocrHint: buildLayoutOcrHint(layout) };
    } catch (error: unknown) {
      console.error('Layout Detect Error:', error);
      return { error: error instanceof Error ? error.message : 'レイアウト検出に失敗しました' };
    }
  }
}
