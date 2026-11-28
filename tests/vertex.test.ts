import { describe, expect, it } from 'vitest';
import { parseDataUrl, parseOcrResponseText } from '../electron/ocr/vertex';

describe('vertex OCR helpers', () => {
  it('DataURL から mimeType と base64 本体を分離できる', () => {
    expect(parseDataUrl('data:image/jpeg;base64,AAAA')).toEqual({
      mimeType: 'image/jpeg',
      data: 'AAAA',
    });
    expect(parseDataUrl('data:image/png;base64,BBBB')).toEqual({
      mimeType: 'image/png',
      data: 'BBBB',
    });
    expect(parseDataUrl('RAWBASE64')).toEqual({
      mimeType: 'image/jpeg',
      data: 'RAWBASE64',
    });
  });

  it('振込日を含むJSON配列を正規化してパースできる', () => {
    const raw = JSON.stringify([
      {
        schoolName: ' 立川第二中学校 ',
        className: '3年2組',
        name: '山田 太郎',
        transferAmount: '12,000円',
        actualPaidAmount: 12000,
        paymentDate: 'R8.11.28',
      },
    ]);
    expect(parseOcrResponseText(raw)).toEqual([
      {
        schoolName: '立川第二中学校',
        className: '3年2組',
        name: '山田 太郎',
        transferAmount: 12000,
        actualPaidAmount: 12000,
        paymentDate: 'R8.11.28',
      },
    ]);
  });

  it('コードフェンス付き・単一オブジェクト・空の振込日にも対応する', () => {
    const raw = '```json\n{"schoolName":"草花小","className":"","name":"東虎次郎","transferAmount":null,"actualPaidAmount":"0000010000","paymentDate":""}\n```';
    expect(parseOcrResponseText(raw)).toEqual([
      {
        schoolName: '草花小',
        className: '',
        name: '東虎次郎',
        transferAmount: null,
        actualPaidAmount: 10000,
        paymentDate: null,
      },
    ]);
  });
});
