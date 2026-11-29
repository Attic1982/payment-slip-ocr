# 振込OCR Ver2.0 (OCR App Ver2.0)

最大150校（約48,000名）の卒業アルバム振込データを SQLite データベースと学校別ローカル画像フォルダで一元管理し、検品・台帳確認・Excelシート出力まで行うデスクトップアプリ（Electron + Next.js + Vertex AI）です。

## 主な機能

- **日次取込・検品（複数日分PDFまとめ読込対応）**
  - 複数PDFをドラッグ＆ドロップまたはファイル選択で連続取込。
  - 用紙記載の学校名を統一ルール（ナンバースクールは `自治体名＋漢数字＋小/中/高校`、それ以外は学校固有名＋区分）で自動登録・照合。
  - 用紙右側「取扱年月日」の抽出、請求額・実入金額の独立抽出、3段階自動氏名照合。
  - 名簿未登録校もOCR氏名を「暫定」表示して確認可能。名簿取込時・氏名再照合時に自動紐づけ。
- **学校別・振込用紙レイアウトテンプレート（任意）**
  - 「名簿・設定」から学校ごとの振込用紙サンプルを読み込み、AIによる項目位置自動検出やドラッグ調整で切り抜き範囲・読取ガイドを個別設定可能（未設定時は標準レイアウトで動作）。
- **学校別・入金台帳 & Excelシート出力**
  - 学校一覧・クラス別進捗表示、画像なしの提出用Excelシート（`集計` シート＋クラス別シート）を出力時に項目を都度選択してオンデマンド生成。
- **データ管理**
  - Electron 39 内蔵 `node:sqlite` を使用（ネイティブモジュール不要で Windows / macOS 両対応）。
  - ワンクリックバックアップ（`VACUUM INTO` + 画像・PDFスナップショット）および復元。

---

## 動作環境・前提条件

- **Node.js**: v22.x 以上（`node:sqlite` を使用）
- **Google Cloud Vertex AI**: サービスアカウントキー（`service-account.json`）

> ⚠️ **セキュリティ注意**: `service-account.json`・`data/`・`samples/`・`release/` は `.gitignore` で除外されています。GitHub には絶対にコミットしないでください。

---

## セットアップ（Windows / macOS 共通）

```bash
git clone <YOUR_GITHUB_REPO_URL>
cd "OCR App Ver2.0"
npm install
```

ルート直下に `service-account.json` を配置するか、アプリ起動後の「名簿・設定」画面からキーファイルを登録してください。

### 開発モード起動

```bash
npm run dev:electron
```

### テスト・型チェック

```bash
npm test
npm run typecheck
```

---

## ビルド手順（Windows / macOS）

### Windows（portable `.exe`）

```bash
npm run build:win
# 出力先: release/振込OCR_2.0.0.exe
```

### macOS（`.dmg`）— Mac環境で実行

```bash
npm run build:mac
# 出力先: release/振込OCR Ver2-2.0.0-*.dmg
```

> **Mac 移植時のメモ**:
> - ネイティブ依存モジュール（`better-sqlite3` 等）は一切使っていないため、Mac 上で `npm install && npm run build:mac` を実行するだけでビルドできます。
> - macOS 版のアプリデータ保存先は既定で `~/Library/Application Support/ocr-app-v2/data` になりますが、「名簿・設定」画面から任意のフォルダ（デスクトップやドキュメント等）に変更できます。
> - Mac の Gatekeeper 対策で未署名アプリが開けない場合は、`xattr -cr "/Applications/振込OCR Ver2.app"` またはシステム設定「プライバシーとセキュリティ」から許可してください。

---

## GitHub 初回登録手順（Windows側）

```bash
git remote add origin https://github.com/<USERNAME>/<REPO>.git
git branch -M main
git push -u origin main
```
