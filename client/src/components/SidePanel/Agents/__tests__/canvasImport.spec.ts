import { CANVAS_CHANNEL, bookmarkletHref, partitionIncoming } from '../canvasImport';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const relay = require('../../../../../public/canvas-relay.js');

const f = (name: string): File => new File(['x'], name);

describe('canvasImport', () => {
  it('builds a bookmark link with no spaces that loads the script from the origin', () => {
    const href = bookmarkletHref('https://gieschat.azurewebsites.net');
    expect(href.startsWith('javascript:')).toBe(true);
    expect(href).toContain('https://gieschat.azurewebsites.net/canvas-import.js');
    expect(href).not.toMatch(/\s/);
  });

  it('uses the same channel name as the relay window', () => {
    expect(CANVAS_CHANNEL).toBe(relay.CHANNEL);
  });

  it('sorts incoming files into accepted, skipped and failed', () => {
    const out = partitionIncoming({
      incoming: [f('a.pdf'), f('a.pdf'), f('rubric.docx'), f('big.pdf'), f('c.pdf'), f('d.pdf')],
      existingNames: new Set(['rubric.docx']),
      remaining: 2,
      validate: (file) => (file.name === 'big.pdf' ? 'com_error_files_upload' : null),
      limitReason: 'limit',
    });
    expect(out.accepted.map((x) => x.name)).toEqual(['a.pdf', 'c.pdf']);
    expect(out.skipped).toEqual(['a.pdf', 'rubric.docx']);
    expect(out.failed).toEqual([
      { name: 'big.pdf', reason: 'com_error_files_upload' },
      { name: 'd.pdf', reason: 'limit' },
    ]);
  });
});
