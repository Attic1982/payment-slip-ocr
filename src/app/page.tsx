'use client';

import { useState, useCallback, useEffect } from 'react';
import { useDropzone } from 'react-dropzone';
import { Upload, FileText, CheckCircle, AlertCircle, RefreshCw, Download, Settings } from 'lucide-react';


import { cropRedBox, cropAmount1, cropAmount2, cropAmount3, redactAddressArea } from '@/utils/image-processor';

type ProcessingStatus = 'idle' | 'processing' | 'completed' | 'error';

interface ExtractionResult {
  page: number;
  schoolName: string;
  className: string;
  name: string;
  status: 'success' | 'error';
  message?: string;
  debugImage?: string;
  paymentStatus?: string;
  amountImages?: string[];
}

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [status, setStatus] = useState<ProcessingStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState<ExtractionResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(true);
  const [modelName, setModelName] = useState('gemini-2.5-flash');
  const [modelNameInput, setModelNameInput] = useState('gemini-2.5-flash');

  // 起動時にAPIキーの存在を確認 + モデル名取得
  useEffect(() => {
    if (window.electron && window.electron.checkServiceKey) {
      window.electron.checkServiceKey().then((exists) => {
        setHasApiKey(exists);
      });
    }
    if (window.electron && window.electron.getModelName) {
      window.electron.getModelName().then((name) => {
        setModelName(name);
        setModelNameInput(name);
      });
    }
  }, []);

  // サービスアカウントキーのアップロード処理
  const handleServiceKeyUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const jsonText = event.target?.result as string;
      try {
        // JSONとして有効かチェック
        JSON.parse(jsonText);
        const result = await window.electron.saveServiceKey(jsonText);
        if (result.success) {
          setHasApiKey(true);
          setShowSettings(false);
          alert('APIキーを保存しました。変更を反映するにはアプリを再起動してください。');
        } else {
          alert('保存に失敗しました: ' + (result.error || '不明なエラー'));
        }
      } catch {
        alert('選択されたファイルは有効なJSONファイルではありません。');
      }
    };
    reader.readAsText(selectedFile);
    // inputをリセット（同じファイルを再選択可能にする）
    e.target.value = '';
  };

  // Handle file selection (common logic)
  const handleFile = useCallback((selectedFile: File) => {
    setFile(selectedFile);
    setError(null);
    setDownloadUrl(null);
    setStatus('idle');
    setResults([]);
    setProgress(0);
  }, []);

  // Listen for menu file open events specific to Electron
  useEffect(() => {
    if (window.electron && window.electron.onOpenFile) {
      window.electron.onOpenFile((fileData) => {
        // Convert received Uint8Array to File object
        const blob = new Blob([fileData.content as unknown as BlobPart], { type: 'application/pdf' });
        const file = new File([blob], fileData.name, { type: 'application/pdf' });
        handleFile(file);
      });
    }
  }, [handleFile]);

  // Global drag & drop handling for Windows compatibility
  useEffect(() => {
    const handleDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('drop', handleDrop);
    };
  }, []);

  const onDrop = useCallback((acceptedFiles: File[]) => {
    if (acceptedFiles.length > 0) {
      handleFile(acceptedFiles[0]);
    }
  }, [handleFile]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'] },
    multiple: false,
    disabled: status === 'processing',
    noClick: false,
    noKeyboard: false
  });

  const handleReset = () => {
    setFile(null);
    setStatus('idle');
    setProgress(0);
    setResults([]);
    setError(null);
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      setDownloadUrl(null);
    }
  };

  // 金額クレンジング関数：カンマ、¥、スペース等を除去して純粋な数値に変換
  const parseAmount = (val: any): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const numStr = String(val).replace(/[^0-9]/g, '');
    if (numStr === '') return null;
    return Number(numStr);
  };

  // ステータス判定ヘルパー関数
  const determinePaymentStatus = (transferAmount: any, actualPaidAmount: any): string => {
    const tAmt = parseAmount(transferAmount);
    const pAmt = parseAmount(actualPaidAmount);

    if (tAmt === null || pAmt === null) {
      return '要確認';
    }

    if (pAmt === tAmt) {
      return '正常';
    } else if (pAmt < tAmt) {
      return '不足';
    } else {
      return '釣銭有';
    }
  };

  // ステータスが「正常」以外かどうか（赤文字表示用）
  const isAbnormalStatus = (paymentStatus: string | undefined): boolean => {
    return paymentStatus !== '正常' && paymentStatus !== undefined && paymentStatus !== '';
  };

  const processFile = async () => {
    if (!file) return;

    setStatus('processing');
    setProgress(0);
    setResults([]);
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      setDownloadUrl(null);
    }

    try {
      // 1. Read PDF (Client-side)
      const arrayBuffer = await file.arrayBuffer();
      const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');

      // Use CDN worker to match the exact version automatically
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

      const loadingTask = pdfjsLib.getDocument({
        data: new Uint8Array(arrayBuffer),
        cMapUrl: '/cmaps/',
        cMapPacked: true,
      });
      const pdf = await loadingTask.promise;
      const numPages = pdf.numPages;

      const newResults: ExtractionResult[] = [];

      for (let i = 1; i <= numPages; i++) {
        try {
          const page = await pdf.getPage(i);
          const viewport = page.getViewport({ scale: 3.0 }); // Higher res for OCR
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          canvas.height = viewport.height;
          canvas.width = viewport.width;

          if (context) {
            await page.render({ canvasContext: context, viewport } as any).promise;

            // --- Excel用の切り抜き画像（AIには送らない） ---
            const redBoxDataUrl = cropRedBox(canvas);
            const amount1DataUrl = cropAmount1(canvas);
            const amount3DataUrl = cropAmount3(canvas);

            // --- 住所欄を黒塗りにした画像をGeminiに送信 ---
            if (!window.electron) throw new Error('Electron environment not detected');

            const redactedDataUrl = redactAddressArea(canvas);
            const geminiResponse = await window.electron.analyzeImage(redactedDataUrl.split(',')[1]);

            // --- 堅牢なJSON抽出ロジック ---
            let data: any = null;

            if (geminiResponse && !geminiResponse.error) {
              if (Array.isArray(geminiResponse)) {
                data = geminiResponse[0] || {};
              } else if (typeof geminiResponse === 'object') {
                const keys = Object.keys(geminiResponse);
                const arrayKey = keys.find(k => Array.isArray(geminiResponse[k]));
                if (arrayKey && geminiResponse[arrayKey].length > 0) {
                  data = geminiResponse[arrayKey][0];
                } else if (geminiResponse.schoolName || geminiResponse.name) {
                  data = geminiResponse;
                } else {
                  data = {};
                }
              } else {
                data = {};
              }
            } else {
              const errorMsg = geminiResponse?.error || 'Geminiからの応答が不正です';
              throw new Error(errorMsg);
            }

            // --- 厳密な数値判定によるステータス判定 ---
            const paymentStatus = determinePaymentStatus(data.transferAmount, data.actualPaidAmount);

            console.log(`Page ${i} - Gemini Result:`, data, `Status: ${paymentStatus}`);

            newResults.push({
              page: i,
              schoolName: data.schoolName || '',
              className: data.className || '',
              name: data.name || '',
              status: 'success',
              message: undefined,
              debugImage: redBoxDataUrl,
              paymentStatus,
              amountImages: [amount1DataUrl, amount3DataUrl]
            });
          }
        } catch (e: any) {
          console.error(`Error processing page ${i}:`, e);
          newResults.push({
            page: i,
            schoolName: '',
            className: '',
            name: '',
            status: 'error',
            message: e.message || '読み取りエラー',
          });
        }

        setProgress(Math.round((i / numPages) * 100));
        setResults([...newResults]);

        // 429エラー（Too Many Requests）対策：2秒のインターバル
        if (i < numPages) {
          await new Promise(resolve => setTimeout(resolve, 2000));
        }
      }

      setStatus('completed');

      // Generate Excel Blob URL immediately
      const url = await generateExcelBlobUrl(newResults);
      setDownloadUrl(url);

    } catch (err) {
      console.error(err);
      setError('処理中にエラーが発生しました。');
      setStatus('error');
    }
  };

  const generateExcelBlobUrl = async (data: ExtractionResult[]) => {
    try {
      // Dynamic import to avoid SSR issues and ensure client-side execution
      const ExcelJS = (await import('exceljs')).default;
      const wb = new ExcelJS.Workbook();

      // Helper to normalize school name for grouping
      // 「立川第二中学校」→「立川第二中」、「拝島小学校」→「拝島小」のように揺らぎを吸収
      // 「小」「中」「高」は学校種別として残す
      const normalizeSchool = (name: string) => {
        if (!name) return 'Unknown';
        let normalized = name
          // スペース・不可視文字を除去
          .replace(/[\s　\u200B-\u200D\uFEFF]+/g, '')
          // 全角数字→半角
          .replace(/[０-９]/g, (s) => String.fromCharCode(s.charCodeAt(0) - 0xFEE0))
          // 全角英字→半角
          .replace(/[Ａ-Ｚａ-ｚ]/g, (s) => String.fromCharCode(s.charCodeAt(0) - 0xFEE0));

        // 学校名末尾の揺らぎを統一（長い表記から順にマッチ）
        // 「高等学校」→「高」、「小学校」→「小」、「中学校」→「中」、「高校」→「高」に統一
        // 「学園」はそのまま除去
        normalized = normalized
          .replace(/高等学校$/, '高')
          .replace(/小学校$/, '小')
          .replace(/中学校$/, '中')
          .replace(/高校$/, '高')
          .replace(/学園$/, '');

        return normalized || 'Unknown';
      };

      // Group by School Name
      const schools: { [key: string]: { name: string, rows: ExtractionResult[] } } = {};
      data.forEach(row => {
        if (row.status === 'success') {
          const schoolKey = normalizeSchool(row.schoolName);
          if (!schools[schoolKey]) {
            schools[schoolKey] = { name: row.schoolName.trim(), rows: [] };
          }
          schools[schoolKey].rows.push(row);
        }
      });

      // Create sheets
      for (const key of Object.keys(schools)) {
        const group = schools[key];

        // Sort by className → name (クラス順 → 名前順)
        group.rows.sort((a, b) => {
          const classA = a.className || '';
          const classB = b.className || '';
          const classCompare = classA.localeCompare(classB, 'ja');
          if (classCompare !== 0) return classCompare;
          return (a.name || '').localeCompare(b.name || '', 'ja');
        });

        // Determine Sheet Name
        let sheetName = group.name;
        if (key === 'Unknown' || !sheetName) {
          sheetName = '学校名判別不能';
        }
        sheetName = sheetName.replace(/[\\/?*[\]]/g, '').substring(0, 31);
        if (!sheetName) sheetName = "Sheet";

        // Ensure unique sheet names
        let uniqueSheetName = sheetName;
        let counter = 1;
        while (wb.getWorksheet(uniqueSheetName)) {
          uniqueSheetName = `${sheetName}_${counter}`;
          counter++;
        }

        const ws = wb.addWorksheet(uniqueSheetName, {
          views: [{ zoomScale: 75 }]
        });

        // カラム定義（classNameを含む）
        const COL_COUNT = 6;
        ws.columns = [
          { header: 'クラス', key: 'className', width: 20 },
          { header: '名前', key: 'name', width: 40 },
          { header: '画像', key: 'image', width: 60 },
          { header: '支払確認', key: 'paymentStatus', width: 30 },
          { header: '金額画像①', key: 'amountImages1', width: 30 },
          { header: '金額画像②', key: 'amountImages2', width: 30 }
        ];

        // Style Header Row
        const headerRow = ws.getRow(1);
        headerRow.font = { size: 14, bold: true };
        headerRow.alignment = { vertical: 'middle', horizontal: 'center' };

        // Helper to get image dimensions
        const getImageDimensions = (base64: string): Promise<{ width: number; height: number }> => {
          return new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              resolve({ width: img.width, height: img.height });
            };
            img.src = base64;
          });
        };

        // Helper: セルサイズに収まるように画像サイズを計算
        const fitImageToCell = (imgWidth: number, imgHeight: number, cellWidthPx: number, cellHeightPx: number) => {
          const scale = Math.min(cellWidthPx / imgWidth, cellHeightPx / imgHeight, 1);
          return { width: imgWidth * scale, height: imgHeight * scale };
        };

        // Add Data and Images with class grouping
        let currentClassName = '\x00'; // sentinel to ensure first class triggers header
        let currentRow = 2; // 1-based, row 1 is header

        for (let i = 0; i < group.rows.length; i++) {
          const row = group.rows[i];
          const rowClassName = row.className || '';

          // クラスが変わったら見出し行を挿入
          if (rowClassName !== currentClassName) {
            // 最初のクラス以外は空白行を挿入
            if (currentClassName !== '\x00') {
              ws.addRow([]);
              currentRow++;
            }
            currentClassName = rowClassName;

            // クラス見出し行
            const classHeaderRow = ws.addRow([currentClassName || '（クラス不明）']);
            classHeaderRow.font = { bold: true, size: 14 };
            classHeaderRow.alignment = { vertical: 'middle', horizontal: 'left' };
            classHeaderRow.height = 30;
            // 見出し行に背景色
            for (let c = 1; c <= COL_COUNT; c++) {
              const cell = classHeaderRow.getCell(c);
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F0FE' } };
              cell.font = { bold: true, size: 14 };
            }
            ws.mergeCells(currentRow, 1, currentRow, COL_COUNT);
            currentRow++;
          }

          // データ行
          const rowObj = ws.addRow({
            className: row.className || '',
            name: row.name,
            paymentStatus: row.paymentStatus || ''
          });
          const rowIndex = currentRow;

          // Set row height to accommodate image
          rowObj.height = 120;

          // Apply styles to cells
          // A: ClassName, B: Name, D: PaymentStatus (C is Image)
          ['A', 'B', 'D'].forEach(col => {
            const cell = ws.getCell(`${col}${rowIndex}`);
            cell.font = { size: 18 };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
          });

          // Conditional Styling for Payment Status
          const statusCell = ws.getCell(`D${rowIndex}`);
          if (isAbnormalStatus(row.paymentStatus)) {
            statusCell.font = { size: 18, color: { argb: 'FFFF0000' }, bold: true }; // Red & Bold
          } else {
            statusCell.font = { size: 18, color: { argb: 'FF000000' } }; // Black
          }

          // メイン画像（col index 2 = C列）
          if (row.debugImage) {
            const base64Data = row.debugImage.split(',')[1];
            const imageId = wb.addImage({
              base64: base64Data,
              extension: 'png',
            });

            const dims = await getImageDimensions(row.debugImage);
            // セルサイズ: width=60文字≈450px, height=120pt≈160px
            const cellWidthPx = 60 * 7.5;
            const cellHeightPx = 120 * 1.33;
            const fitted = fitImageToCell(dims.width, dims.height, cellWidthPx, cellHeightPx);

            ws.addImage(imageId, {
              tl: { col: 2, row: rowIndex - 1 }, // col 2 = 画像列 (C)
              ext: { width: fitted.width, height: fitted.height },
              editAs: 'oneCell'
            });
          }

          // 金額画像（col index 4, 5 = E, F列）
          if (row.amountImages && row.amountImages.length === 2) {
            for (let imgIdx = 0; imgIdx < 2; imgIdx++) {
              const base64 = row.amountImages[imgIdx].split(',')[1];
              const imageId = wb.addImage({
                base64: base64,
                extension: 'png',
              });

              // Col 0:Class, 1:Name, 2:Image, 3:Status, 4:Amt1, 5:Amt2
              const colIndex = 4 + imgIdx;

              const dims = await getImageDimensions(row.amountImages[imgIdx]);
              // セルサイズ: width=30文字≈225px, height=120pt≈160px
              const cellWidthPx = 30 * 7.5;
              const cellHeightPx = 120 * 1.33;
              const fitted = fitImageToCell(dims.width, dims.height, cellWidthPx, cellHeightPx);

              ws.addImage(imageId, {
                tl: { col: colIndex, row: rowIndex - 1 },
                ext: { width: fitted.width, height: fitted.height },
                editAs: 'oneCell'
              });
            }
          }

          currentRow++;
        }
      }

      // Add Error Sheet if any
      const errors = data.filter(r => r.status === 'error');
      if (errors.length > 0) {
        const wsErrors = wb.addWorksheet('Errors');
        wsErrors.columns = [
          { header: 'ページ番号', key: 'page', width: 10 },
          { header: 'エラー内容', key: 'message', width: 50 }
        ];
        errors.forEach(err => {
          wsErrors.addRow({
            page: err.page,
            message: err.message
          });
        });
      }

      // Generate binary output
      const buffer = await wb.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

      return window.URL.createObjectURL(blob);

    } catch (e: any) {
      console.error('Excel Generation Error:', e);
      alert('Excelデータの生成中にエラーが発生しました: ' + e.message);
      return null;
    }
  };

  // Helper to get filename
  const getDownloadFilename = () => {
    if (!file) return 'result.xlsx';
    let name = file.name.replace(/\.pdf$/i, '');
    name = name.replace(/[\\/:*?"<>|]/g, '_');
    return name + '.xlsx';
  };

  return (
    <main className="min-h-screen bg-gray-50 p-8 font-sans text-gray-800">
      <div className="max-w-4xl mx-auto bg-white rounded-xl shadow-lg overflow-hidden">
        <div className="p-8">
          {/* Header with Settings Button */}
          <div className="flex justify-between items-start mb-2">
            <div>
              <h1 className="text-3xl font-bold text-gray-900">振込情報抽出アプリ</h1>
              <p className="text-gray-500 mt-1">PDFをアップロードして、手書き文字を読み取りExcelに出力します。</p>
            </div>
            <button
              onClick={() => setShowSettings(true)}
              className="flex items-center px-4 py-2 text-sm bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors border border-gray-200"
            >
              <Settings size={16} className="mr-1.5" />
              設定
            </button>
          </div>

          {/* APIキー未登録の警告 */}
          {!hasApiKey && (
            <div className="mb-6 p-4 bg-yellow-50 border border-yellow-300 rounded-lg flex items-start text-yellow-800">
              <AlertCircle className="mr-3 mt-0.5 flex-shrink-0" size={20} />
              <div>
                <p className="font-bold">APIキーが登録されていません</p>
                <p className="text-sm mt-1">右上の「設定」ボタンから、Google Cloud の service-account.json ファイルをアップロードしてください。</p>
              </div>
            </div>
          )}

          {/* Settings Modal */}
          {showSettings && (
            <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={() => setShowSettings(false)}>
              <div className="bg-white rounded-2xl shadow-2xl p-8 max-w-lg w-full mx-4" onClick={(e) => e.stopPropagation()}>
                <div className="flex justify-between items-center mb-6">
                  <h2 className="text-xl font-bold text-gray-900">⚙️ 設定</h2>
                  <button onClick={() => setShowSettings(false)} className="text-gray-400 hover:text-gray-600 text-2xl leading-none">&times;</button>
                </div>
                <div className="space-y-6">
                  {/* APIキー登録セクション */}
                  <div>
                    <h3 className="text-sm font-semibold text-gray-700 mb-2">Google Cloud サービスアカウントキー</h3>
                    <div className="p-4 bg-blue-50 rounded-lg text-sm text-blue-800 mb-3">
                      <p>Google Cloud Console からダウンロードした <code className="bg-blue-100 px-1 rounded">service-account.json</code> ファイルを選択してください。</p>
                    </div>
                    <div>
                      <label className="block w-full cursor-pointer">
                        <div className="flex items-center justify-center px-6 py-4 border-2 border-dashed border-gray-300 rounded-xl hover:border-blue-400 hover:bg-gray-50 transition-colors">
                          <Upload size={20} className="mr-2 text-gray-500" />
                          <span className="text-gray-600">JSONファイルを選択</span>
                        </div>
                        <input
                          type="file"
                          accept=".json"
                          className="hidden"
                          onChange={handleServiceKeyUpload}
                        />
                      </label>
                    </div>
                    <div className="flex items-center text-sm text-gray-500 mt-2">
                      <span className={`inline-block w-2 h-2 rounded-full mr-2 ${hasApiKey ? 'bg-green-500' : 'bg-red-500'}`}></span>
                      {hasApiKey ? 'APIキー: 登録済み ✓' : 'APIキー: 未登録'}
                    </div>
                  </div>

                  {/* AIモデル設定セクション */}
                  <div className="border-t border-gray-200 pt-4">
                    <h3 className="text-sm font-semibold text-gray-700 mb-2">AIモデル設定</h3>
                    <div className="p-3 bg-gray-50 rounded-lg text-xs text-gray-600 mb-3">
                      <p>使用するGeminiモデル名を指定します。（例: <code className="bg-gray-200 px-1 rounded">gemini-2.5-flash</code>, <code className="bg-gray-200 px-1 rounded">gemini-2.5-pro</code>）</p>
                    </div>
                    <div className="flex items-center space-x-3">
                      <input
                        type="text"
                        value={modelNameInput}
                        onChange={(e) => setModelNameInput(e.target.value)}
                        className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 focus:border-transparent"
                        placeholder="gemini-2.5-flash"
                      />
                      <button
                        onClick={async () => {
                          if (window.electron && window.electron.saveModelName) {
                            const result = await window.electron.saveModelName(modelNameInput);
                            if (result.success) {
                              setModelName(modelNameInput);
                              alert('モデル名を保存しました。次回の解析から反映されます。');
                            } else {
                              alert('保存に失敗しました: ' + (result.error || '不明なエラー'));
                            }
                          }
                        }}
                        className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap"
                      >
                        保存
                      </button>
                    </div>
                    <p className="text-xs text-gray-400 mt-1">現在のモデル: <span className="font-medium text-gray-600">{modelName}</span></p>
                  </div>
                </div>
                <div className="mt-6 flex justify-end">
                  <button
                    onClick={() => setShowSettings(false)}
                    className="px-5 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition-colors"
                  >
                    閉じる
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="mb-8"></div>

          {/* Drag & Drop Zone */}
          <div
            {...getRootProps()}
            className={`border-2 border-dashed rounded-xl p-12 text-center cursor-pointer transition-colors
              ${isDragActive ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-blue-400 hover:bg-gray-50'}
              ${status === 'processing' ? 'opacity-50 cursor-not-allowed' : ''}
            `}
          >
            <input {...getInputProps()} />
            <div className="flex flex-col items-center justify-center space-y-4">
              <div className="p-4 bg-blue-100 rounded-full text-blue-600">
                {file ? <FileText size={40} /> : <Upload size={40} />}
              </div>
              <div>
                {file ? (
                  <p className="text-lg font-medium text-gray-900">{file.name}</p>
                ) : (
                  <>
                    <p className="text-lg font-medium text-gray-900">PDFファイルをここにドラッグ＆ドロップ</p>
                    <p className="text-sm text-gray-500">またはクリックしてファイルを選択</p>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Actions */}
          {file && status !== 'processing' && (
            <div className="mt-8 flex justify-center space-x-4">
              <button
                onClick={processFile}
                className="px-6 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 transition-colors shadow-md flex items-center"
              >
                <CheckCircle className="mr-2" size={20} />
                データ抽出開始
              </button>
              <button
                onClick={handleReset}
                className="px-6 py-3 bg-gray-200 text-gray-700 rounded-lg font-medium hover:bg-gray-300 transition-colors flex items-center"
              >
                <RefreshCw className="mr-2" size={20} />
                リセット
              </button>
            </div>
          )}

          {/* Download Button (Native Link) */}
          {status === 'completed' && downloadUrl && (
            <div className="mt-8 flex justify-center">
              <a
                href={downloadUrl}
                download={getDownloadFilename()}
                className="px-8 py-4 bg-green-600 text-white rounded-lg font-bold text-lg hover:bg-green-700 transition-colors shadow-lg flex items-center animate-bounce cursor-pointer no-underline"
              >
                <Download className="mr-2" size={24} />
                Excelをダウンロード
              </a>
            </div>
          )}

          {/* Progress Bar */}
          {status === 'processing' && (
            <div className="mt-8 space-y-2">
              <div className="flex justify-between text-sm font-medium text-gray-700">
                <span>処理中...</span>
                <span>{progress}%</span>
              </div>
              <div className="w-full bg-gray-200 rounded-full h-2.5">
                <div
                  className="bg-blue-600 h-2.5 rounded-full transition-all duration-300"
                  style={{ width: `${progress}%` }}
                ></div>
              </div>
            </div>
          )}

          {/* Error Message */}
          {error && (
            <div className="mt-8 p-4 bg-red-50 border border-red-200 rounded-lg flex items-start text-red-700">
              <AlertCircle className="mr-3 mt-0.5" size={20} />
              <span>{error}</span>
            </div>
          )}

          {/* Results Summary */}
          {results.length > 0 && (
            <div className="mt-12">
              <h2 className="text-xl font-bold text-gray-900 mb-4">抽出結果</h2>
              <div className="bg-gray-50 rounded-lg border border-gray-200 overflow-hidden">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-100">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">ページ</th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">画像</th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">学校名</th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">クラス</th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">名前</th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">支払確認</th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">ステータス</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {results.map((res, idx) => (
                      <tr key={idx}>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{res.page}</td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          {res.debugImage && (
                            <img src={res.debugImage} alt="Debug" className="h-20 object-contain border border-gray-300" />
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{res.schoolName}</td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{res.className}</td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">{res.name}</td>
                        <td className={`px-6 py-4 whitespace-nowrap text-sm font-bold ${isAbnormalStatus(res.paymentStatus) ? 'text-red-600' : 'text-green-700'}`}>
                          {res.paymentStatus}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          {res.status === 'success' ? (
                            <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-green-100 text-green-800">
                              成功
                            </span>
                          ) : (
                            <div className="flex flex-col items-start">
                              <span className="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-red-100 text-red-800">
                                エラー
                              </span>
                              {res.message && (
                                <span className="text-xs text-red-600 mt-1 max-w-xs break-words">
                                  {res.message}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
