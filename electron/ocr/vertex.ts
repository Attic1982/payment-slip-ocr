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
   - 【読み取り箇所】金融機関（郵便局・銀行・コンビニ等）が押印または印字した「受付日付印（取扱日付印・領収日付印）」や、用紙右下の機械処理印字に含まれる日付。
   - 和暦（例: "R8.11.28", "令和8年11月28日", "8.11.28"）や西暦（例: "2026/11/28", "26.11.28"）など、印字・押印されている日付表記をそのまま文字列で出力すること。
   - 読み取れない・印字や押印が無い場合は null を出力すること。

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
          systemInstruction: OCR_SYSTEM_INSTRUCTION,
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
}
