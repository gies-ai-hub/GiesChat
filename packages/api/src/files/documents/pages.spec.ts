import type { PdfPageRoute } from 'librechat-data-provider';
import type { PageReaders, PageSource } from './pages';
import { isUnreadableText, joinPages, routePages, wordShare } from './pages';

jest.mock('@librechat/data-schemas', () => ({ logger: { warn: jest.fn() } }));

const CLEAN =
  'Read chapter nine before class and answer the discussion prompt in three hundred words.';
const GARBLED = '\u0003\u0011 \u0015\u0012\u0017 \u0007\u0010\u0013 ¤¦ ¨ª «¬ ­®¯';

const page = (text: string): PageSource => ({
  text,
  render: async () => ({ png: Buffer.from(text.slice(0, 6)), images: 0, shapes: 0 }),
});

const ocrOf = (pages: number[]) => new Map(pages.map((i) => [i, `ocr of page ${i + 1}`]));

type Mocked = { [K in keyof PageReaders]: jest.Mock };

const readers = (decisions: (PdfPageRoute | null)[], overrides: Partial<Mocked> = {}): Mocked => {
  const queue = [...decisions];
  return {
    decide: jest.fn(async () => queue.shift() ?? null),
    ocr: jest.fn(async (pages: number[]) => ocrOf(pages)),
    vision: jest.fn(async () => 'chart table'),
    ...overrides,
  };
};

describe('routePages', () => {
  it('reads each page by its decided route, OCR pages in one request, in page order', async () => {
    const r = readers(['text', 'ocr', 'vision', 'ocr']);
    const pages = [page(CLEAN), page(GARBLED), page('Fig 3'), page('')];

    const result = await routePages(pages, r, { concurrency: 1 });

    expect(result).toEqual({
      texts: [CLEAN, 'ocr of page 2', 'chart table', 'ocr of page 4'],
      routes: ['text', 'ocr', 'vision', 'ocr'],
    });
    expect(r.ocr).toHaveBeenCalledTimes(1);
    expect(r.ocr).toHaveBeenCalledWith([1, 3], expect.any(AbortSignal));
  });

  it('sends pages Luna cannot read to OCR, and keeps the text layer when OCR fails or is blank', async () => {
    const r = readers(['vision', 'ocr', 'ocr', 'vision'], {
      vision: jest
        .fn()
        .mockRejectedValueOnce(new Error('NO_CONTENT'))
        .mockResolvedValueOnce('chart table'),
      ocr: jest
        .fn()
        .mockRejectedValueOnce(new Error('429'))
        .mockResolvedValueOnce(new Map([[0, 'ocr of chart']])),
    });

    const result = await routePages([page('Fig 3'), page(GARBLED), page(CLEAN), page('Fig 4')], r, {
      concurrency: 1,
    });

    expect(result).toEqual({
      texts: ['ocr of chart', GARBLED, CLEAN, 'chart table'],
      routes: ['ocr', 'text', 'text', 'vision'],
    });
    expect(r.ocr).toHaveBeenNthCalledWith(2, [0], expect.any(AbortSignal));
  });

  it('routes by real words when Decision-1.1 gives no answer or the page cannot be drawn', async () => {
    const r = readers([null, null]);
    const undrawable = (text: string) => ({
      text,
      render: () => Promise.reject(new Error('no canvas')),
    });

    const result = await routePages(
      [page(GARBLED), page(CLEAN), undrawable(GARBLED), undrawable(CLEAN)],
      r,
      { concurrency: 1 },
    );

    expect(result.routes).toEqual(['ocr', 'text', 'ocr', 'text']);
    expect(r.decide).toHaveBeenCalledTimes(2);
    expect(r.ocr).toHaveBeenCalledWith([0, 2], expect.any(AbortSignal));
  });

  it('stops at the time limit and keeps every unread page as its text layer', async () => {
    const hang = (_pages: number[], signal: AbortSignal) =>
      new Promise<Map<number, string>>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted'))),
      );
    const r = readers(['ocr', 'ocr', 'ocr'], { ocr: jest.fn(hang) });
    const started = Date.now();

    const result = await routePages([page(GARBLED), page(GARBLED), page(GARBLED)], r, {
      budgetMs: 30,
    });

    expect(Date.now() - started).toBeLessThan(1000);
    expect(result).toEqual({
      texts: [GARBLED, GARBLED, GARBLED],
      routes: ['text', 'text', 'text'],
    });
  });
});

describe('joinPages', () => {
  it('heads each page like whole-document OCR, except a single page', () => {
    expect(joinPages(['only'])).toBe('only');
    expect(joinPages(['one', 'two'])).toBe('# PAGE 1\none\n\n# PAGE 2\ntwo');
  });
});

describe('wordShare', () => {
  it('scores glyph noise 0 and prose well above the OCR line', () => {
    expect(wordShare(GARBLED)).toBe(0);
    expect(wordShare('')).toBe(0);
    expect(wordShare(CLEAN)).toBeGreaterThan(0.6);
  });
});

describe('isUnreadableText', () => {
  it('flags glyph noise only, never empty text, prose or Canvas HTML', () => {
    expect(isUnreadableText(GARBLED)).toBe(true);
    expect(isUnreadableText(undefined)).toBe(false);
    expect(isUnreadableText('  \n')).toBe(false);
    expect(isUnreadableText(CLEAN)).toBe(false);
    const html =
      '<!DOCTYPE html><html><head><meta charset="utf-8"><title>About Your Instructors</title></head>' +
      '<body><h1>About Your Instructors</h1><p>Office hours are on Tuesday.</p></body></html>';
    expect(isUnreadableText(html)).toBe(false);
  });
});
