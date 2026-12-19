import * as fs from 'fs';
import * as path from 'path';
import { setTimeout as sleep } from 'timers/promises';
import { logger } from '@librechat/data-schemas';
import type { PdfPageRoute } from 'librechat-data-provider';
import type { PDFDocumentProxy, PDFPageProxy, TextItem } from 'pdfjs-dist/types/src/display/api';
import type { ModelTestEndpoint } from '~/admin/modelTest';
import { askDecision } from '~/utils/decision';
import { performOCR } from '~/files/mistral/crud';
import { extractImageMarkdown } from '~/files/image';

/** Messages only: a failed request's error carries its body, the whole document in base64. */
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Sized to Azure's 230 s request limit, leaving room for the upload, storage and indexing. */
const BUDGET_MS = 120_000;
const CONCURRENCY = 8;
const LONG_SIDE_PX = 1568;
const DECISION_TIMEOUT_MS = 5_000;
const OCR_TIMEOUT_MS = 60_000;
/** Azure Mistral OCR refuses documents of more than 30 pages. */
const OCR_MAX_PAGES = 30;
const OCR_RETRIES = 3;
const STATE_TEXT_CHARS = 1_200;
/** Below this share of real words, a page with no decision goes to OCR. */
const MIN_WORD_SHARE = 0.3;
const WORD = /^[A-Za-z][a-z]{2,}[.,;:]?$/;

/** Criteria keys are the ones measured against Decision-1.1 on 2026-12-18. */
const ROUTE_QUESTION = {
  type: 'choice' as const,
  instructions: 'Which method turns this PDF page into text a course assistant can read?',
  criteria: {
    text_layer:
      'The extracted text is readable and holds what the page says; the page is mostly running text or simple tables.',
    ocr: 'The page shows text, but the extracted text is empty, garbled symbols, or missing most of it (a scan or a broken font).',
    vision_llm:
      "The page's meaning is in a chart, diagram, figure or photo that text alone cannot capture.",
  },
};

const ROUTES: Record<string, PdfPageRoute> = {
  text_layer: 'text',
  ocr: 'ocr',
  vision_llm: 'vision',
};

export type PageImage = { png: Buffer; images: number; shapes: number };

export type PageSource = { text: string; render: () => Promise<PageImage> };

export type PageReaders = {
  decide: (text: string, image: PageImage, signal: AbortSignal) => Promise<PdfPageRoute | null>;
  /** Reads the given 0-based pages in as few OCR requests as the service allows. */
  ocr: (pages: number[], signal: AbortSignal) => Promise<Map<number, string>>;
  vision: (png: Buffer, signal: AbortSignal) => Promise<string>;
};

export type OcrSettings = { apiKey: string; baseURL: string; model: string };

/** Share of whitespace-separated tokens that look like words; Canvas-printed pages score 0. */
export function wordShare(text: string): number {
  const tokens = text.split(/\s+/).filter(Boolean);
  return tokens.length ? tokens.filter((token) => WORD.test(token)).length / tokens.length : 0;
}

/**
 * Stored text that has characters but almost no words: a PDF whose fonts carry no Unicode
 * map (Canvas pages printed to PDF) score 0, readable documents and Canvas HTML 0.19 and up.
 * ponytail: a numbers-only CSV would be flagged too; none is an agent document today.
 */
export const isUnreadableText = (text?: string | null): boolean =>
  typeof text === 'string' && text.trim().length > 0 && wordShare(text.slice(0, 20_000)) < 0.1;

const byRule = (text: string): PdfPageRoute => (wordShare(text) < MIN_WORD_SHARE ? 'ocr' : 'text');

/** Same page headers as whole-document Mistral OCR writes, so stored text keeps one shape. */
export const joinPages = (texts: string[]): string =>
  texts.length === 1 ? texts[0] : texts.map((text, i) => `# PAGE ${i + 1}\n${text}`).join('\n\n');

const stateFor = (text: string, image: PageImage): string =>
  [
    'Page image: image:page.png',
    '',
    "Text extracted from the page's text layer:",
    text.slice(0, STATE_TEXT_CHARS) || '(nothing)',
    '',
    `Measured on this page: ${text.trim().length} characters of extracted text; ` +
      `${Math.round(wordShare(text) * 100)}% of extracted tokens are real words; ` +
      `${image.images} images; ${image.shapes} groups of drawn shapes.`,
  ].join('\n');

async function eachLimited(
  items: number[],
  limit: number,
  signal: AbortSignal,
  task: (i: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !signal.aborted) {
      const i = items[next++];
      await task(i).catch((error) =>
        logger.warn(`[pdfPages] Page ${i + 1} kept its text: ${reason(error)}`),
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Reads every page by its own route. Decision-1.1 picks a route for each page; the OCR pages
 * then go out together, and each chart page goes to Luna, whose failures join a second OCR
 * request. A page keeps its text layer unless a non-empty read replaces it within `budgetMs`,
 * so no failure or timeout can leave a page worse than the text library.
 */
export async function routePages(
  pages: PageSource[],
  readers: PageReaders,
  {
    budgetMs = BUDGET_MS,
    concurrency = CONCURRENCY,
  }: { budgetMs?: number; concurrency?: number } = {},
): Promise<{ texts: string[]; routes: PdfPageRoute[] }> {
  const texts = pages.map((page) => page.text);
  const routes: PdfPageRoute[] = pages.map(() => 'text');
  const wanted: PdfPageRoute[] = pages.map(() => 'text');
  const charts = new Map<number, Buffer>();
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), budgetMs);
  const all = pages.map((_page, i) => i);

  const keep = (i: number, route: PdfPageRoute, markdown: string | undefined) => {
    if (markdown?.trim()) {
      texts[i] = markdown.trim();
      routes[i] = route;
    }
  };

  const ocr = async (indices: number[]) => {
    if (!indices.length || stop.signal.aborted) {
      return;
    }
    indices.sort((a, b) => a - b);
    try {
      const read = await readers.ocr(indices, stop.signal);
      indices.forEach((i) => keep(i, 'ocr', read.get(i)));
    } catch (error) {
      logger.warn(
        `[pdfPages] OCR failed for ${indices.length} page(s); they kept their text: ${reason(error)}`,
      );
    }
  };

  const vision = async (indices: number[]) => {
    const failed: number[] = [];
    await eachLimited(indices, concurrency, stop.signal, async (i) => {
      try {
        keep(i, 'vision', await readers.vision(charts.get(i) as Buffer, stop.signal));
      } catch (error) {
        logger.warn(`[pdfPages] Page ${i + 1}: Luna failed, trying OCR: ${reason(error)}`);
      }
      if (routes[i] !== 'vision') {
        failed.push(i);
      }
    });
    await ocr(failed);
  };

  try {
    await eachLimited(all, concurrency, stop.signal, async (i) => {
      let image: PageImage;
      try {
        image = await pages[i].render();
      } catch (error) {
        logger.warn(
          `[pdfPages] Page ${i + 1} could not be drawn; routed by its words: ${reason(error)}`,
        );
        wanted[i] = byRule(texts[i]);
        return;
      }
      wanted[i] = (await readers.decide(texts[i], image, stop.signal)) ?? byRule(texts[i]);
      if (wanted[i] === 'vision') {
        charts.set(i, image.png);
      }
    });
    const routed = (route: PdfPageRoute) => all.filter((i) => wanted[i] === route);
    await Promise.all([ocr(routed('ocr')), vision(routed('vision'))]);
  } finally {
    clearTimeout(timer);
  }
  if (stop.signal.aborted) {
    logger.warn(`[pdfPages] Stopped after ${budgetMs} ms; unread pages kept their text layer`);
  }
  return { texts, routes };
}

type CanvasEntry = {
  canvas: { encode: (format: 'png') => Promise<Buffer> };
  context: Parameters<PDFPageProxy['render']>[0]['canvasContext'];
};
type CanvasFactory = {
  create: (width: number, height: number) => CanvasEntry;
  destroy: (entry: CanvasEntry) => void;
};

/**
 * ponytail: pdfjs draws on the main thread, about 30-80 ms a page; move rendering to a worker
 * thread if large uploads ever slow other requests.
 */
async function renderPage(
  pdf: PDFDocumentProxy,
  page: PDFPageProxy,
  ops: { images: Set<number>; path: number },
): Promise<PageImage> {
  const operators = await page.getOperatorList();
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: LONG_SIDE_PX / Math.max(base.width, base.height) });
  const factory = pdf.canvasFactory as CanvasFactory;
  const entry = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
  try {
    await page.render({ canvasContext: entry.context, viewport, background: 'white' }).promise;
    return {
      png: await entry.canvas.encode('png'),
      images: operators.fnArray.filter((fn) => ops.images.has(fn)).length,
      shapes: operators.fnArray.filter((fn) => fn === ops.path).length,
    };
  } finally {
    factory.destroy(entry);
    page.cleanup();
  }
}

/** Retries a request Azure refused with 429, after the wait it asks for. */
async function withRetry<T>(call: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      const response = (
        error as { response?: { status?: number; headers?: Record<string, string> } }
      ).response;
      if (response?.status !== 429 || attempt > OCR_RETRIES) {
        throw error;
      }
      const seconds = Number(response.headers?.['retry-after']) || 5 * attempt;
      await sleep(seconds * 1000, undefined, { signal });
    }
  }
}

const chunks = (items: number[], size: number): number[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_x, i) =>
    items.slice(i * size, (i + 1) * size),
  );

/**
 * One OCR request per 30 pages. A PDF within Azure's limit is sent whole with the page list,
 * so only those pages are read and billed; a longer one has its pages copied out by pdfjs.
 */
const ocrReader =
  (pdf: PDFDocumentProxy, data: Buffer, ocr: OcrSettings): PageReaders['ocr'] =>
  async (indices, signal) => {
    const read = new Map<number, string>();
    for (const chunk of chunks(indices, OCR_MAX_PAGES)) {
      const whole = pdf.numPages <= OCR_MAX_PAGES;
      const bytes = whole
        ? data
        : Buffer.from(await pdf.extractPages([{ document: null, includePages: chunk }]));
      const result = await withRetry(
        () =>
          performOCR({
            ...ocr,
            url: `data:application/pdf;base64,${bytes.toString('base64')}`,
            documentType: 'document_url',
            pages: whole ? chunk : undefined,
            signal: AbortSignal.any([signal, AbortSignal.timeout(OCR_TIMEOUT_MS)]),
          }),
        signal,
      );
      for (const page of result.pages ?? []) {
        read.set(whole ? page.index : chunk[page.index], page.markdown);
      }
    }
    return read;
  };

const readersFor = ({
  pdf,
  data,
  filename,
  ocr,
  endpoint,
}: {
  pdf: PDFDocumentProxy;
  data: Buffer;
  filename: string;
  ocr: OcrSettings;
  endpoint: ModelTestEndpoint | null;
}): PageReaders => ({
  decide: async (text, image, signal) => {
    const choice = await askDecision({
      label: 'pdfPages',
      name: 'route',
      question: ROUTE_QUESTION,
      state: stateFor(text, image),
      assets: {
        'page.png': { type: 'image', format: 'png', data_base64: image.png.toString('base64') },
      },
      timeoutMs: DECISION_TIMEOUT_MS,
      signal,
    });
    return choice ? ROUTES[choice] : null;
  },
  ocr: ocrReader(pdf, data, ocr),
  vision: (png, signal) =>
    extractImageMarkdown({ endpoint, image: png, mimetype: 'image/png', filename, signal }),
});

const STANDARD_FONTS = path.join(
  path.dirname(require.resolve('pdfjs-dist/package.json')),
  'standard_fonts',
  path.sep,
);

/**
 * A PDF agent document as text, each page read by the route Decision-1.1 picks for it: its
 * own text layer, Mistral OCR (scans, Canvas pages with unreadable fonts) or GPT-6 Luna
 * (charts, diagrams). `routes` records which one produced each page.
 */
export async function readPdfPages({
  filePath,
  filename,
  ocr,
  endpoint,
  budgetMs,
}: {
  filePath: string;
  filename: string;
  ocr: OcrSettings;
  endpoint: ModelTestEndpoint | null;
  budgetMs?: number;
}): Promise<{ text: string; routes: PdfPageRoute[] }> {
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = await fs.promises.readFile(filePath);
  /* A copy, because pdfjs may detach the buffer it is given. */
  const pdf = await getDocument({
    data: Uint8Array.from(data),
    standardFontDataUrl: STANDARD_FONTS,
  }).promise;
  const ops = {
    images: new Set<number>([
      OPS.paintImageXObject,
      OPS.paintInlineImageXObject,
      OPS.paintImageMaskXObject,
    ]),
    path: OPS.constructPath,
  };
  try {
    const pages: PageSource[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const text = content.items
        .filter((item): item is TextItem => 'str' in item)
        .map((item) => item.str + (item.hasEOL ? '\n' : ' '))
        .join('')
        .trim();
      pages.push({ text, render: () => renderPage(pdf, page, ops) });
    }
    const readers = readersFor({ pdf, data, filename, ocr, endpoint });
    const { texts, routes } = await routePages(pages, readers, { budgetMs });
    return { text: joinPages(texts), routes };
  } finally {
    await pdf.destroy();
  }
}
