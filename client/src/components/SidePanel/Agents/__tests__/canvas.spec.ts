import {
  CANVAS_CHANNEL,
  CANVAS_MEMORY_KEY,
  bookmarkletHref,
  partitionIncoming,
  readCanvasMemory,
} from '../canvas';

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

  describe('readCanvasMemory', () => {
    const stored = (value: unknown) => ({
      getItem: (key: string) => (key === relay.MEMORY_KEY ? JSON.stringify(value) : null),
    });
    const host = 'gieschat.azurewebsites.net';

    it('reads the key the relay window writes', () => {
      expect(CANVAS_MEMORY_KEY).toBe(relay.MEMORY_KEY);
      const memory = stored({
        courseUrl: 'https://canvas.illinois.edu/courses/350',
        course: 'BADM 350',
        agentId: 'agent_a',
      });
      expect(readCanvasMemory(memory, host)).toEqual({
        courseUrl: 'https://canvas.illinois.edu/courses/350',
        course: 'BADM 350',
      });
    });

    it('returns nothing for any address but a course home on a trusted Canvas', () => {
      const urls = [
        'javascript:alert(1)',
        'https://evil.example/courses/350',
        'https://canvas.illinois.edu/courses/350/files',
        'https://canvas.illinois.edu/',
        'http://localhost:3092/courses/350',
      ];
      urls.forEach((courseUrl) =>
        expect(readCanvasMemory(stored({ courseUrl, course: 'BADM 350' }), host)).toBeNull(),
      );
      expect(
        readCanvasMemory(
          stored({ courseUrl: 'http://localhost:3092/courses/350', course: 'BADM 350' }),
          'localhost',
        ),
      ).toEqual({ courseUrl: 'http://localhost:3092/courses/350', course: 'BADM 350' });
    });

    it('returns nothing when the course name is missing or the stored value is not JSON', () => {
      expect(
        readCanvasMemory(stored({ courseUrl: 'https://canvas.illinois.edu/courses/350' }), host),
      ).toBeNull();
      expect(readCanvasMemory({ getItem: () => '{oops' }, host)).toBeNull();
      expect(readCanvasMemory({ getItem: () => null }, host)).toBeNull();
    });
  });

  it('sorts incoming files into accepted, replaced, skipped and failed', () => {
    const out = partitionIncoming({
      incoming: [f('a.pdf'), f('a.pdf'), f('rubric.docx'), f('big.pdf'), f('c.pdf'), f('d.pdf')],
      existingNames: new Set(['rubric.docx']),
      remaining: 2,
      validate: (file) => (file.name === 'big.pdf' ? 'com_error_files_upload' : null),
      limitReason: 'limit',
    });
    expect(out.accepted.map((x) => x.name)).toEqual(['a.pdf', 'rubric.docx', 'c.pdf']);
    expect(out.replaced).toEqual(['rubric.docx']);
    expect(out.skipped).toEqual(['a.pdf']);
    expect(out.failed).toEqual([
      { name: 'big.pdf', reason: 'com_error_files_upload' },
      { name: 'd.pdf', reason: 'limit' },
    ]);
  });
});
