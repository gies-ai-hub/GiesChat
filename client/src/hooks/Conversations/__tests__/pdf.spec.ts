import { exportTextBlocks, textPdf } from '../pdf';

const objectOffsets = (pdf: string) => {
  const table = pdf.slice(pdf.indexOf('xref\n'));
  return [...table.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
};

describe('textPdf', () => {
  it('writes a PDF whose cross-reference table points at every object', () => {
    const pdf = textPdf('Midterm review', [{ text: 'Hello (world) \\ done', size: 11 }]);
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf.endsWith('%%EOF\n')).toBe(true);
    objectOffsets(pdf).forEach((at, i) => {
      expect(pdf.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
    const startxref = Number(pdf.match(/startxref\n(\d+)/)?.[1]);
    expect(pdf.slice(startxref, startxref + 4)).toBe('xref');
    expect(pdf).toContain('(Hello \\(world\\) \\\\ done) Tj');
    expect(pdf).toContain('/Title (Midterm review)');
  });

  it('stays ASCII, so its length is its byte count, and prints unsupported characters as ?', () => {
    const pdf = textPdf('Café', [{ text: 'Price “€5” 😀 δ', size: 11 }]);
    expect([...pdf].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
    expect(pdf).toContain('(Price \\223\\2005\\224 ? ?) Tj');
  });

  it('breaks long text across pages', () => {
    const blocks = Array.from({ length: 120 }, (_, i) => ({ text: `Line ${i}`, size: 11 }));
    expect(textPdf('Long', blocks)).toMatch(/\/Count 3 >>/);
  });
});

describe('exportTextBlocks', () => {
  it('bolds section headings and sender lines and drops separators and fences', () => {
    const text = [
      'Conversation',
      '########################',
      'title: Midterm review',
      '',
      '>> Student (Dec 16, 2026, 2:49 PM):',
      'What is WACC?',
      '',
      '>> FIN 221 Problem Set Helper (Dec 16, 2026, 2:50 PM):',
      '### Short answer',
      '- **WACC** is the weighted average cost of capital.',
      '```',
      'wacc = e/v * re',
      '```',
    ].join('\n');

    expect(exportTextBlocks('Midterm review', text)).toEqual([
      { text: 'Midterm review', size: 16, bold: true },
      { text: '', size: 11 },
      { text: '', size: 13 },
      { text: 'Conversation', size: 13, bold: true },
      { text: 'title: Midterm review', size: 11 },
      { text: '', size: 11 },
      { text: 'Student (Dec 16, 2026, 2:49 PM)', size: 11, bold: true },
      { text: 'What is WACC?', size: 11 },
      { text: '', size: 11 },
      { text: 'FIN 221 Problem Set Helper (Dec 16, 2026, 2:50 PM)', size: 11, bold: true },
      { text: 'Short answer', size: 11, bold: true },
      { text: '• WACC is the weighted average cost of capital.', size: 11 },
      { text: 'wacc = e/v * re', size: 11 },
    ]);
  });
});
