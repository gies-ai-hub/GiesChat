import { CANVAS_CHANNEL, bookmarkletHref, partitionIncoming } from '../canvas';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const relay = require('../../../../../public/canvas-relay.js');

const f = (name: string): File => new File(['x'], name);

describe('canvasImport', () => {
  it('builds a bookmark link with no spaces that runs and loads the script from the origin', () => {
    const origin = 'https://gieschat.azurewebsites.net';
    const href = bookmarkletHref(origin);
    expect(href).not.toMatch(/\s/);
    expect(href.startsWith('javascript:')).toBe(true);
    const appended: { src?: string }[] = [];
    const doc = {
      createElement: () => ({}),
      body: { appendChild: (node: { src?: string }) => appended.push(node) },
    };
    new Function('document', href.slice('javascript:'.length))(doc);
    expect(appended).toHaveLength(1);
    expect(appended[0].src?.startsWith(`${origin}/canvas-import.js?v=`)).toBe(true);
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
