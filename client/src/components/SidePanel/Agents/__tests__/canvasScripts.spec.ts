const NOW = new Date('2026-12-10T12:00:00Z');

describe('canvas-import.js', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const s = require('../../../../../public/canvas-import.js');

  it('parses Canvas JSON with or without the while(1); prefix', () => {
    expect(s.parseCanvasJson('while(1);[{"id":1}]')).toEqual([{ id: 1 }]);
    expect(s.parseCanvasJson('[{"id":1}]')).toEqual([{ id: 1 }]);
  });

  it('reads the rel="next" URL from a Link header', () => {
    expect(
      s.nextLink(
        '<https://canvas.illinois.edu/api/v1/courses/1/files?page=2&per_page=100>; rel="next", <https://canvas.illinois.edu/api/v1/courses/1/files?page=1&per_page=100>; rel="first"',
      ),
    ).toBe('https://canvas.illinois.edu/api/v1/courses/1/files?page=2&per_page=100');
    expect(s.nextLink('<https://x/a?page=1>; rel="current"')).toBeNull();
    expect(s.nextLink(null)).toBeNull();
  });

  it('follows rel="next" across every page of a listing', async () => {
    const pages: Record<string, { items: number[]; link: string | null }> = {
      p1: { items: Array.from({ length: 100 }, (_, i) => i), link: '<p2>; rel="next"' },
      p2: { items: Array.from({ length: 100 }, (_, i) => 100 + i), link: '<p3>; rel="next"' },
      p3: { items: Array.from({ length: 50 }, (_, i) => 200 + i), link: null },
    };
    const fetchPage = jest.fn((url: string) => Promise.resolve(pages[url]));
    const all = await s.fetchAll('p1', fetchPage);
    expect(all).toHaveLength(250);
    expect(all[249]).toBe(249);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('finds the course id only on a course page', () => {
    expect(s.courseIdFrom('/courses/61234/files')).toBe('61234');
    expect(s.courseIdFrom('/')).toBeNull();
    expect(s.courseIdFrom('/courses')).toBeNull();
  });

  it('keeps only file types GiesChat can read', () => {
    expect(s.isReadableFile({ display_name: 'Case – Tesla.PDF' })).toBe(true);
    expect(s.isReadableFile({ display_name: 'Lecture 1.mp4' })).toBe(false);
  });

  it('flags items students cannot see', () => {
    expect(s.isHidden('file', { hidden: false, locked: true })).toBe(true);
    expect(s.isHidden('file', { hidden: false, locked: false, hidden_for_user: false })).toBe(
      false,
    );
    expect(s.isHidden('page', { published: false })).toBe(true);
    expect(s.isHidden('assignment', { published: true })).toBe(false);
  });

  it('builds safe file names and HTML documents', () => {
    expect(s.safeName('Week 3: Porter/Five?')).toBe('Week 3- Porter-Five-');
    expect(s.pageHtml('A <b>', '<p>x</p>')).toContain('<h1>A &lt;b&gt;</h1><p>x</p>');
  });

  it('writes all assignments into one document', () => {
    const html = s.assignmentsHtml(
      [
        {
          name: 'Case Memo 1',
          due_at: '2027-02-06T23:59:00Z',
          points_possible: 100,
          description: '<p>Read the case.</p>',
        },
        { name: 'Reflection', due_at: null, points_possible: 10, description: null },
      ],
      'BADM 350',
      NOW,
    );
    expect(html).toContain('<h1>Assignments: BADM 350</h1>');
    expect(html).toContain('Imported Dec 10, 2026. Due dates may have changed in Canvas since.');
    expect(html).toContain('<h2>Case Memo 1</h2>');
    expect(html).toContain('100 points');
    expect(html).toContain('No due date');
    expect(html).toContain('<p>Read the case.</p>');
    expect(s.assignmentsFileName('BADM 350', NOW)).toBe(
      'Assignments (BADM 350, imported Dec 10).html',
    );
  });

  it('keeps downloading after one item fails and names the failure', async () => {
    const fetchItem = jest.fn((item: { name: string }) =>
      item.name === 'b'
        ? Promise.reject(new Error('403'))
        : Promise.resolve(new File(['x'], `${item.name}.pdf`)),
    );
    const result = await s.downloadAll([{ name: 'a' }, { name: 'b' }, { name: 'c' }], fetchItem);
    expect(result.files).toHaveLength(2);
    expect(result.failed).toEqual(['b']);
    expect(fetchItem).toHaveBeenCalledTimes(3);
  });

  it('opens the relay window, or reports a blocked popup', () => {
    expect(s.openRelay(() => null, 'https://gieschat.azurewebsites.net')).toEqual({
      error: 'popup-blocked',
    });
    const win = {} as Window;
    const open = jest.fn(() => win);
    expect(s.openRelay(open, 'https://gieschat.azurewebsites.net')).toEqual({ win });
    expect(open).toHaveBeenCalledWith(
      'https://gieschat.azurewebsites.net/canvas-relay.html',
      'gieschat-canvas-relay',
      'popup,width=420,height=220',
    );
  });
});

describe('canvas-relay.js', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const r = require('../../../../../public/canvas-relay.js');

  it('accepts only the exact Canvas origin', () => {
    expect(r.isCanvasOrigin('https://canvas.illinois.edu')).toBe(true);
    expect(r.isCanvasOrigin('https://canvas.illinois.edu.evil.com')).toBe(false);
    expect(r.isCanvasOrigin('http://canvas.illinois.edu')).toBe(false);
    expect(r.isCanvasOrigin('https://illinoisedu.instructure.com')).toBe(false);
  });

  it('trusts the fake Canvas only when the relay itself runs on localhost', () => {
    expect(r.isCanvasOrigin('http://localhost:3092', 'localhost')).toBe(true);
    expect(r.isCanvasOrigin('http://localhost:3092', 'gieschat.azurewebsites.net')).toBe(false);
    expect(r.isCanvasOrigin('http://localhost:3093', 'localhost')).toBe(false);
    expect(r.isCanvasOrigin('https://canvas.illinois.edu', 'gieschat.azurewebsites.net')).toBe(
      true,
    );
  });

  it('shares its constants with the Canvas script', () => {
    expect(r.CHANNEL).toBe('gieschat-canvas-import');
    expect(r.ACK_TIMEOUT_MS).toBe(3000);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    expect(require('../../../../../public/canvas-import.js').CHANNEL_MESSAGES).toEqual({
      relayReady: 'gieschat-canvas-relay-ready',
      files: 'gieschat-canvas-files',
      result: 'gieschat-canvas-result',
    });
  });
});
