// ponytail: a text-only PDF (wrapped Helvetica lines, bold headings; no images, tables or styling),
// ported from the Canvas import's writer (client/public/canvas-import.js, which can't import
// modules). Characters outside WinAnsi (emoji, math, CJK) print as "?" and the PDF is untagged;
// switch to a real renderer if exports need either.

export type PdfBlock = { text: string; size: number; bold?: boolean };

const PAGE = { width: 612, height: 792, margin: 72 };

/** Helvetica advance widths (1/1000 em) for ASCII 32-126, from its AFM. */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** Punctuation outside Latin-1 that WinAnsiEncoding still has. */
const WIN_ANSI: Record<string, number> = {
  '€': 0x80,
  '…': 0x85,
  '‘': 0x91,
  '’': 0x92,
  '“': 0x93,
  '”': 0x94,
  '•': 0x95,
  '–': 0x96,
  '—': 0x97,
  '™': 0x99,
  '\u00a0': 0x20,
  '\t': 0x20,
};

function winAnsi(ch: string): number {
  const mapped = WIN_ANSI[ch];
  if (mapped != null) {
    return mapped;
  }
  const code = ch.codePointAt(0) ?? 0x3f;
  return (code >= 32 && code < 127) || (code >= 0xa1 && code < 256) ? code : 0x3f;
}

function textWidth(text: string, size: number, bold = false): number {
  let units = 0;
  for (const ch of text) {
    const code = winAnsi(ch);
    units += code >= 32 && code < 127 ? HELVETICA[code - 32] : 556;
  }
  return (units * size * (bold ? 1.1 : 1)) / 1000; // ponytail: bold is about 10% wider
}

/** Greedy word wrap; a word wider than the line is broken. */
function wrapText(text: string, size: number, bold: boolean, maxWidth: number): string[] {
  const fits = (s: string) => textWidth(s, size, bold) <= maxWidth;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) {
      lines.push(line);
    }
    line = word;
    while (!fits(line)) {
      const chars = [...line];
      let cut = chars.length - 1;
      while (cut > 1 && !fits(chars.slice(0, cut).join(''))) {
        cut -= 1;
      }
      lines.push(chars.slice(0, cut).join(''));
      line = chars.slice(cut).join('');
    }
  }
  return line ? [...lines, line] : lines;
}

function pdfString(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = winAnsi(ch);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += `\\${String.fromCharCode(code)}`;
    } else {
      out += code > 126 ? `\\${code.toString(8).padStart(3, '0')}` : String.fromCharCode(code);
    }
  }
  return out;
}

/** A US Letter PDF of the blocks; a block with blank text is a half-line gap. All ASCII, so its length is its byte count. */
export function textPdf(title: string, blocks: PdfBlock[]): string {
  const { width, height, margin } = PAGE;
  const pages: string[][] = [[]];
  let y = height - margin;
  for (const block of blocks) {
    const lead = block.size * 1.35;
    if (block.text.trim() === '') {
      y -= lead / 2;
      continue;
    }
    for (const line of wrapText(block.text, block.size, block.bold === true, width - 2 * margin)) {
      if (y - lead < margin) {
        pages.push([]);
        y = height - margin;
      }
      y -= lead;
      pages[pages.length - 1].push(
        `BT /${block.bold === true ? 'F2' : 'F1'} ${block.size} Tf ${margin} ${y.toFixed(1)} Td (${pdfString(line)}) Tj ET`,
      );
    }
  }
  const font = (name: string) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Lang (en) >>',
    '',
    font('Helvetica'),
    font('Helvetica-Bold'),
    `<< /Title (${pdfString(title)}) /Producer (GiesChat) >>`,
  ];
  const kids = pages.map((lines) => {
    const content = lines.join('\n');
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents ${objects.length} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`,
    );
    return `${objects.length} 0 R`;
  });
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  const entries = offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

const SEPARATOR = /^#+$/;
const MD_HEADING = /^#{1,6}\s+/;
const MD_BULLET = /^(\s*)[-*+]\s+/;

/** Lays out the plain-text export: section headings and ">> Sender (time):" lines bold, light markdown cleanup. */
export function exportTextBlocks(title: string, text: string): PdfBlock[] {
  const lines = text.split('\n');
  const blocks: PdfBlock[] = [
    { text: title, size: 16, bold: true },
    { text: '', size: 11 },
  ];
  lines.forEach((line, i) => {
    if (SEPARATOR.test(line) || line.trimStart().startsWith('```')) {
      return;
    }
    if (SEPARATOR.test(lines[i + 1] ?? '')) {
      blocks.push({ text: '', size: 13 }, { text: line, size: 13, bold: true });
      return;
    }
    if (line.startsWith('>> ')) {
      blocks.push({ text: line.slice(3).replace(/:$/, ''), size: 11, bold: true });
      return;
    }
    if (MD_HEADING.test(line)) {
      blocks.push({
        text: line.replace(MD_HEADING, '').replace(/\*\*/g, ''),
        size: 11,
        bold: true,
      });
      return;
    }
    blocks.push({ text: line.replace(MD_BULLET, '$1• ').replace(/\*\*/g, ''), size: 11 });
  });
  return blocks;
}
