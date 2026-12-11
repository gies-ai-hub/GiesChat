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
    expect(s.isReadableFile({ display_name: 'Old deck.ppt' })).toBe(false);
    expect(s.isReadableFile({ display_name: 'Notes.rtf' })).toBe(false);
  });

  describe('isHidden', () => {
    const folders = new Map(
      [
        { id: 1, parent_folder_id: null },
        { id: 2, parent_folder_id: 1 },
        { id: 3, parent_folder_id: 2, hidden: true },
        { id: 4, parent_folder_id: 3 },
        { id: 5, parent_folder_id: 1, lock_at: '2026-12-01T00:00:00Z' },
      ].map((folder) => [folder.id, folder]),
    );
    const hidden = (item: object, kind = 'file') => s.isHidden(kind, item, folders, NOW);

    it('flags files hidden, locked or scheduled away from students', () => {
      expect(hidden({ hidden: false, locked: true })).toBe(true);
      expect(hidden({ hidden: false, locked: false, hidden_for_user: false })).toBe(false);
      expect(hidden({ folder_id: 2, unlock_at: '2027-01-09T00:00:00Z' })).toBe(true);
      expect(hidden({ folder_id: 2, lock_at: '2026-12-01T00:00:00Z' })).toBe(true);
      expect(hidden({ folder_id: 2, unlock_at: '2026-12-01T00:00:00Z' })).toBe(false);
    });

    it('flags a file inside a hidden or locked folder, however deep', () => {
      expect(hidden({ folder_id: 3 })).toBe(true);
      expect(hidden({ folder_id: 4 })).toBe(true);
      expect(hidden({ folder_id: 5 })).toBe(true);
    });

    it('leaves a file in a visible folder with no schedule unflagged', () => {
      expect(hidden({ folder_id: 2 })).toBe(false);
      expect(s.isHidden('file', { folder_id: 4 }, new Map(), NOW)).toBe(false);
    });

    it('flags only unpublished Pages and assignments', () => {
      expect(hidden({ published: false }, 'page')).toBe(true);
      expect(hidden({ published: true }, 'assignment')).toBe(false);
    });

    it('flags an announcement scheduled to post later', () => {
      expect(
        hidden({ published: true, delayed_post_at: '2026-12-15T00:00:00Z' }, 'announcement'),
      ).toBe(true);
      expect(
        hidden({ published: true, delayed_post_at: '2026-12-01T00:00:00Z' }, 'announcement'),
      ).toBe(false);
    });
  });

  it('drops generic content types so GiesChat infers the type from the extension', () => {
    expect(s.fileType('unknown/unknown')).toBe('');
    expect(s.fileType('application/octet-stream')).toBe('');
    expect(s.fileType(undefined)).toBe('');
    expect(s.fileType('application/pdf')).toBe('application/pdf');
  });

  it('labels a PDF that Canvas gives a generic type, since GiesChat cannot infer PDF', () => {
    expect(s.fileType('unknown/unknown', 'Case.PDF')).toBe('application/pdf');
    expect(s.fileType('application/octet-stream', 'Syllabus.pdf')).toBe('application/pdf');
    expect(s.fileType('', 'Rubric.docx')).toBe('');
  });

  describe('groupByModule', () => {
    const files = [
      { id: 1, display_name: 'Syllabus.pdf' },
      { id: 2, display_name: 'Answer key.pdf', hidden: true },
      { id: 3, display_name: 'Lecture.mp4' },
      { id: 4, display_name: 'Old syllabus.pdf' },
    ];
    const pages = [{ url: 'reading', title: 'Reading' }];
    const assignments = [{ id: 7, name: 'Memo' }];
    const fileItem = (content_id: number, extra: object = {}) => ({
      type: 'File',
      content_id,
      published: true,
      ...extra,
    });
    const mod = (id: number, items: object[], extra: object = {}) => ({
      id,
      name: `Module ${id}`,
      position: id,
      published: true,
      unlock_at: null,
      items: items.map((item, i) => ({ position: i + 1, ...item })),
      ...extra,
    });
    const group = (modules: object[] | null, extra: object = {}) =>
      s.groupByModule({
        modules,
        files,
        pages,
        assignments,
        isItemHidden: (_kind: string, item: { hidden?: boolean }) => Boolean(item.hidden),
        now: NOW,
        ...extra,
      });
    const reasons = (list: { reason: string | null }[]) => list.map((row) => row.reason);
    type Row = { kind: string; item: { id?: number; url?: string }; hidden: boolean };
    const rows = (list: Row[]) =>
      list.map((row) => [row.kind, row.item.id ?? row.item.url, row.hidden]);

    it('hides an item in an unpublished module', () => {
      const [section] = group([mod(1, [fileItem(1)], { published: false })]).sections;
      expect(section.unpublished).toBe(true);
      expect(rows(section.rows)).toEqual([['file', 1, true]]);
    });

    it('hides an item in a module that unlocks later', () => {
      const later = group([mod(1, [fileItem(1)], { unlock_at: '2027-01-09T00:00:00Z' })]);
      expect(rows(later.sections[0].rows)).toEqual([['file', 1, true]]);
      expect(later.sections[0].opens).toBe('2027-01-09T00:00:00Z');
      const open = group([mod(1, [fileItem(1)], { unlock_at: '2026-12-01T00:00:00Z' })]);
      expect(rows(open.sections[0].rows)).toEqual([['file', 1, false]]);
      expect(open.sections[0].opens).toBeNull();
    });

    it('hides an unpublished module item', () => {
      const [section] = group([mod(1, [fileItem(1, { published: false })])]).sections;
      expect(rows(section.rows)).toEqual([['file', 1, true]]);
      expect(reasons(section.rows)).toEqual(['module']);
    });

    it('says whether the module or the item itself hides a row', () => {
      const { sections } = group([
        mod(1, [fileItem(1), { type: 'Page', page_url: 'reading', published: true }], {
          published: false,
        }),
        mod(2, [fileItem(2), { type: 'Assignment', content_id: 7, published: true }]),
      ]);
      expect(reasons(sections[0].rows)).toEqual(['module', 'module']);
      expect(reasons(sections[1].rows)).toEqual(['item', null]);
    });

    it('shows an item in several modules once, under the first module where students see it', () => {
      const { sections } = group([
        mod(2, [fileItem(1)]),
        mod(1, [fileItem(1)], { published: false }),
      ]);
      expect(sections.map((section: { id: number }) => section.id)).toEqual([1, 2]);
      expect(rows(sections[0].rows)).toEqual([]);
      expect(rows(sections[1].rows)).toEqual([['file', 1, false]]);
    });

    it('counts quizzes, web links and unreadable files instead of listing them', () => {
      const [section] = group([
        mod(1, [
          { type: 'Quiz', content_id: 50 },
          { type: 'SubHeader', title: 'Before class' },
          { type: 'ExternalUrl', external_url: 'https://example.com' },
          fileItem(3),
          { type: 'Page', page_url: 'reading', published: true },
        ]),
      ]).sections;
      expect(section.notShown).toEqual({ quiz: 1, discussion: 0, link: 1, tool: 0, unreadable: 1 });
      expect(rows(section.rows)).toEqual([['page', 'reading', false]]);
      expect(s.notShownText(section.notShown)).toBe(
        "Not shown: 1 quiz, 1 web link, 1 file GiesChat can't read.",
      );
      expect(s.notShownText({ quiz: 2, discussion: 0, link: 0, tool: 0, unreadable: 2 })).toBe(
        "Not shown: 2 quizzes, 2 files GiesChat can't read.",
      );
    });

    it('puts readable items in no module in loose', () => {
      const { loose } = group([mod(1, [fileItem(1)])]);
      expect(rows(loose.rows)).toEqual([
        ['file', 2, true],
        ['file', 4, false],
        ['page', 'reading', false],
        ['assignment', 7, false],
      ]);
    });

    it('hides items in no module while their tab is hidden', () => {
      const hiddenTabKinds = new Set(['file', 'page']);
      const tabHidden = group([mod(1, [fileItem(1)])], { hiddenTabKinds }).loose.rows;
      expect(rows(tabHidden)).toEqual([
        ['file', 2, true],
        ['file', 4, true],
        ['page', 'reading', true],
        ['assignment', 7, false],
      ]);
      expect(reasons(tabHidden)).toEqual(['item', 'tab', 'tab', null]);
      const tabShown = group([mod(1, [fileItem(1)])]).loose.rows;
      expect(rows(tabShown)[1]).toEqual(['file', 4, false]);
    });

    it('leaves out assignments a module already holds as a quiz or discussion', () => {
      const { loose } = group(
        [
          mod(1, [
            { type: 'Quiz', content_id: 50 },
            { type: 'Discussion', content_id: 60 },
          ]),
        ],
        {
          files: [],
          pages: [],
          assignments: [
            { id: 7, name: 'Memo' },
            { id: 8, name: 'Quiz 1', quiz_id: 50 },
            { id: 9, name: 'Debate', discussion_topic: { id: 60 } },
            { id: 10, name: 'Quiz in no module', quiz_id: 51 },
          ],
        },
      );
      expect(rows(loose.rows)).toEqual([
        ['assignment', 7, false],
        ['assignment', 10, false],
      ]);
    });

    it('returns null when the course has no modules', () => {
      expect(group([])).toBeNull();
      expect(group(null)).toBeNull();
    });
  });

  it('omits the updated date of a Page when Canvas has none', () => {
    expect(s.KINDS.page.meta({ updated_at: '2026-11-10T15:00:00Z' })).toBe('Updated Nov 10');
    expect(s.KINDS.page.meta({})).toBe('');
    expect(s.KINDS.page.meta({ updated_at: 'soon' })).toBe('');
  });

  it('builds safe file names and HTML documents', () => {
    expect(s.safeName('Week 3: Porter/Five?')).toBe('Week 3- Porter-Five-');
    expect(s.pageHtml('A <b>', '<p>x</p>')).toContain('<h1>A &lt;b&gt;</h1><p>x</p>');
  });

  it('writes all assignments into one document', () => {
    const html = s.bundleHtml(
      'assignment',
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
    expect(s.bundleFileName('assignment', 'BADM 350', NOW)).toBe(
      'Assignments (BADM 350, imported Dec 10).html',
    );
  });

  it('writes discussion prompts into one document, saying replies are left out', () => {
    const html = s.bundleHtml(
      'discussion',
      [
        {
          title: 'Airlines <forces>',
          message: '<p>Pick one force.</p>',
          posted_at: '2026-09-01T14:00:00Z',
        },
      ],
      'BADM 350',
      NOW,
    );
    expect(html).toContain('Discussion prompts only; student replies are not included.');
    expect(html).toContain(
      '<h2>Airlines &lt;forces&gt;</h2><p>Posted Sep 1, 2026</p><p>Pick one force.</p>',
    );
    expect(s.bundleFileName('announcement', 'BADM 350', NOW)).toBe(
      'Announcements (BADM 350, imported Dec 10).html',
    );
  });

  describe('PDF documents', () => {
    it('reads headings, paragraphs, list items and table rows out of Canvas HTML', () => {
      const blocks = s.htmlBlocks(
        '<h2>Week 1</h2><p>Read <b>the case</b>.<br>Then post.</p><script>alert(1)</script>' +
          '<ul><li>Buyers<ul><li>Switching costs</li></ul></li></ul>' +
          '<table><tr><th>Memo</th><td>50%</td></tr></table>',
      );
      expect(
        blocks.map((b: { text: string; bold: boolean; indent: number }) => [
          b.text,
          b.bold,
          b.indent,
        ]),
      ).toEqual([
        ['Week 1', true, 0],
        ['Read the case.', false, 0],
        ['Then post.', false, 0],
        ['• Buyers', false, 18],
        ['• Switching costs', false, 36],
        ['Memo | 50%', false, 0],
      ]);
    });

    it('writes a PDF whose cross-reference table points at every object', () => {
      const pdf: string = s.textPdf('Syllabus (BADM 350)', '<p>It’s due Friday \\ noon.</p>');
      expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
      expect(pdf.endsWith('%%EOF\n')).toBe(true);
      expect(pdf).toContain('(Syllabus \\(BADM 350\\)) Tj');
      expect(pdf).toContain('(It\\222s due Friday \\\\ noon.) Tj');
      expect([...pdf].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
      const xref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
      expect(pdf.slice(xref, xref + 4)).toBe('xref');
      const offsets = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
        Number(m[1]),
      );
      offsets.forEach((at, i) =>
        expect(pdf.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`),
      );
    });

    it('wraps long lines inside the margins and starts new pages', () => {
      const pdf: string = s.textPdf(
        'Notes',
        `<p>${'Buyer power rises when switching costs fall. '.repeat(400)}</p>`,
      );
      expect(Number(/\/Count (\d+)/.exec(pdf)![1])).toBeGreaterThan(1);
      const lines = [...pdf.matchAll(/Td \((.*)\) Tj/g)].map((m) => m[1]);
      expect(lines.length).toBeGreaterThan(100);
      expect(Math.max(...lines.map((line) => line.length))).toBeLessThan(110);
    });
  });

  describe('course tabs', () => {
    const tabs = [
      { id: 'files', label: 'Files', position: 4, hidden: true, visibility: 'admins' },
      { id: 'home', label: 'Home', position: 1, visibility: 'public' },
      { id: 'context_external_tool_7', label: 'McGraw-Hill Connect', position: 3 },
      { id: 'modules', label: 'Modules', position: 2, visibility: 'public' },
      { id: 'pages', label: 'Course pages', position: 6, hidden: true },
      { id: 'announcements', label: 'Announcements', position: 5, hidden: true },
      { id: 'syllabus', label: 'Syllabus', position: 7 },
    ];
    const file = (id: number, extra: object = {}) => ({ id, display_name: `F${id}.pdf`, ...extra });
    const data = {
      course: {
        id: 350,
        name: 'BADM 350',
        course_code: 'BADM 350',
        syllabus_body: '<p>Grading</p>',
      },
      files: [file(1), file(2), { id: 3, display_name: 'Lecture.mp4' }],
      pages: [{ url: 'loose', title: 'Loose' }],
      assignments: [],
      folders: [],
      modules: [
        {
          id: 1,
          name: 'Week 1',
          position: 1,
          published: true,
          items: [{ type: 'File', content_id: 1, position: 1, published: true }],
        },
      ],
      announcements: [{ id: 9, title: 'Welcome', published: true }],
      discussions: null,
    };
    const { sendable, other } = s.courseTabs(tabs);
    const contents = s.tabContents(data, sendable, NOW);

    it("lists the tabs it reads in Canvas order, keeping the course's labels and hidden eyes", () => {
      expect(sendable).toEqual([
        { id: 'modules', label: 'Modules', hidden: false },
        { id: 'files', label: 'Files', hidden: true },
        { id: 'announcements', label: 'Announcements', hidden: true },
        { id: 'pages', label: 'Course pages', hidden: true },
        { id: 'syllabus', label: 'Syllabus', hidden: false },
      ]);
      expect(other).toEqual(['Home', 'McGraw-Hill Connect']);
      expect(s.courseTabs(null).sendable.map((tab: { id: string }) => tab.id)).toEqual([
        'announcements',
        'syllabus',
        'modules',
        'assignments',
        'discussions',
        'pages',
        'files',
      ]);
    });

    it('hides files and Pages in no module behind their hidden tab, but not announcements', () => {
      type Row = { item: { id?: number; url?: string }; hidden: boolean; reason: string | null };
      const view = (rows: Row[]) => rows.map((row) => [row.item.id ?? row.item.url, row.reason]);
      expect(view(contents.file)).toEqual([
        [1, null],
        [2, 'tab'],
      ]);
      expect(view(contents.page)).toEqual([['loose', 'tab']]);
      expect(view(contents.announcement)).toEqual([[9, null]]);
      expect(contents.inModules.has(data.files[0])).toBe(true);
      expect(contents.unreadable).toBe(1);
      expect(contents.syllabus).toHaveLength(1);
    });

    it('applies no tab rule when Canvas did not return the modules', () => {
      const unknown = s.tabContents({ ...data, modules: null }, sendable, NOW);
      expect(unknown.modules).toBeNull();
      expect(unknown.file.map((row: { reason: string | null }) => row.reason)).toEqual([
        null,
        null,
      ]);
    });

    it('sums up each tab for step 1, and marks tabs with nothing to send', () => {
      expect(s.tabSummary('modules', contents)).toEqual({
        meta: '1 module \u00b7 1 item',
        empty: false,
      });
      expect(s.tabSummary('files', contents)).toEqual({
        meta: '2 files \u00b7 1 not in a module',
        empty: false,
      });
      expect(s.tabSummary('announcements', contents)).toEqual({
        meta: '1 announcement \u00b7 saved as one document',
        empty: false,
      });
      expect(s.tabSummary('syllabus', contents)).toEqual({ meta: 'One document', empty: false });
      expect(s.tabSummary('assignments', contents)).toEqual({
        meta: 'Nothing GiesChat can read here.',
        empty: true,
      });
      expect(s.tabSummary('discussions', contents)).toEqual({
        meta: "Canvas didn't return this course's discussions.",
        empty: true,
      });
    });

    it('writes the syllabus and bundles as PDFs when PDF is chosen', async () => {
      const jobs = s.buildJobs(
        [
          { kind: 'syllabus', item: data.course },
          { kind: 'discussion', item: { title: 'Airlines', message: '<p>Pick one.</p>' } },
        ],
        '/api/v1/courses/350',
        data.course,
        'pdf',
      );
      expect(jobs.map((job: { name: string }) => job.name)).toEqual([
        'Syllabus (BADM 350).pdf',
        expect.stringMatching(/^Discussions \(BADM 350, imported .+\)\.pdf$/),
      ]);
      const file = await jobs[0].load();
      expect([file.name, file.type]).toEqual(['Syllabus (BADM 350).pdf', 'application/pdf']);
    });

    it('sends the syllabus and each kind of bundle as one document apiece', async () => {
      const picked = [
        { kind: 'syllabus', item: data.course },
        { kind: 'announcement', item: { title: 'Welcome', message: '<p>Hi</p>' } },
        { kind: 'announcement', item: { title: 'Memo due', message: '<p>Friday</p>' } },
        { kind: 'discussion', item: { title: 'Airlines', message: '<p>Pick one.</p>' } },
      ];
      const jobs = s.buildJobs(picked, '/api/v1/courses/350', data.course);
      expect(jobs.map((job: { name: string }) => job.name)).toEqual([
        'Syllabus (BADM 350).html',
        expect.stringMatching(/^Announcements \(BADM 350, imported .+\)\.html$/),
        expect.stringMatching(/^Discussions \(BADM 350, imported .+\)\.html$/),
      ]);
      const read = (file: Blob) =>
        new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.readAsText(file);
        });
      expect(await read(await jobs[0].load())).toContain(
        '<h1>Syllabus: BADM 350</h1><p>Grading</p>',
      );
      const announcements = await read(await jobs[1].load());
      expect(announcements).toContain('<h2>Welcome</h2>');
      expect(announcements).toContain('<h2>Memo due</h2>');
    });
  });

  it('keeps downloading after an item fails and gives each failure a reason', async () => {
    const errors: Record<string, Error> = {
      b: new Error('Canvas answered 403'),
      c: new TypeError('Failed to fetch'),
    };
    const fetchItem = jest.fn((item: { name: string }) =>
      errors[item.name]
        ? Promise.reject(errors[item.name])
        : Promise.resolve(new File(['x'], `${item.name}.pdf`)),
    );
    const result = await s.downloadAll(
      [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }],
      fetchItem,
    );
    expect(result.files).toHaveLength(2);
    expect(result.failed).toEqual([
      { name: 'b', reason: 'Canvas answered 403' },
      { name: 'c', reason: "Canvas didn't let GiesChat download this file" },
    ]);
    expect(fetchItem).toHaveBeenCalledTimes(4);
  });

  describe('loadCourse', () => {
    const realFetch = global.fetch;
    const answer = (ok: boolean, body = '[]') =>
      Promise.resolve({
        ok,
        status: ok ? 200 : 500,
        text: () => Promise.resolve(body),
        headers: { get: () => null },
      });
    const fakeFetch = (fail: string) =>
      jest.fn((url: string) => {
        if (url.includes(fail)) {
          return fail === 'folders'
            ? Promise.reject(new TypeError('Failed to fetch'))
            : answer(false);
        }
        return url.startsWith('/api/v1/courses/350?include')
          ? answer(true, '{"name":"BADM 350"}')
          : answer(true);
      }) as unknown as typeof fetch;

    afterEach(() => {
      global.fetch = realFetch;
    });

    it('loads the rest of the course when one list fails', async () => {
      global.fetch = fakeFetch('/pages');
      await expect(s.loadCourse('/api/v1/courses/350')).resolves.toEqual({
        course: { name: 'BADM 350' },
        files: [],
        pages: null,
        assignments: [],
        folders: [],
        modules: [],
        tabs: [],
        announcements: [],
        discussions: [],
      });
    });

    it('fetches the items of a module Canvas sent without them', async () => {
      global.fetch = jest.fn((url: string) => {
        if (url.includes('/modules?include[]=items')) {
          return answer(true, '[{"id":5,"items_count":120},{"id":6,"items":[]}]');
        }
        if (url.includes('/modules/5/items?per_page=100')) {
          return answer(true, '[{"id":9,"type":"Quiz"}]');
        }
        return url === '/api/v1/courses/350' ? answer(true, '{}') : answer(true);
      }) as unknown as typeof fetch;
      await expect(s.loadCourse('/api/v1/courses/350')).resolves.toMatchObject({
        modules: [
          { id: 5, items_count: 120, items: [{ id: 9, type: 'Quiz' }] },
          { id: 6, items: [] },
        ],
      });
    });

    it('treats failed modules or tabs calls as no modules and unknown tabs', async () => {
      global.fetch = fakeFetch('modules');
      await expect(s.loadCourse('/api/v1/courses/350')).resolves.toMatchObject({ modules: null });
      global.fetch = fakeFetch('tabs');
      await expect(s.loadCourse('/api/v1/courses/350')).resolves.toMatchObject({ tabs: null });
    });

    it('treats a failed folders list as no folder info', async () => {
      global.fetch = fakeFetch('folders');
      await expect(s.loadCourse('/api/v1/courses/350')).resolves.toMatchObject({
        files: [],
        folders: null,
      });
    });

    it('fails when the course itself does not load', async () => {
      global.fetch = fakeFetch('/api/v1/courses/350');
      await expect(s.loadCourse('/api/v1/courses/350')).rejects.toThrow('Canvas answered 500');
    });
  });

  describe('handOff', () => {
    const origin = 'https://gieschat.azurewebsites.net';
    const course = { name: 'BADM 350' };
    let controller: AbortController;
    const relayWindow = () => ({ close: jest.fn(), postMessage: jest.fn() });

    beforeEach(() => {
      controller = new AbortController();
    });

    afterEach(() => {
      controller.abort();
      jest.useRealTimers();
    });

    it('sends nothing and closes the relay window when every download fails', async () => {
      const win = relayWindow();
      const jobs = [
        { name: 'a.pdf', load: () => Promise.reject(new TypeError('Failed to fetch')) },
      ];
      await expect(s.handOff(win, origin, course, jobs, controller.signal)).resolves.toEqual({
        sent: false,
        result: null,
        failed: [{ name: 'a.pdf', reason: "Canvas didn't let GiesChat download this file" }],
      });
      expect(win.close).toHaveBeenCalled();
      expect(win.postMessage).not.toHaveBeenCalled();
    });

    it('closes the relay window when GiesChat never answers', async () => {
      jest.useFakeTimers();
      const win = relayWindow();
      const jobs = [{ name: 'a.pdf', load: () => Promise.resolve(new File(['x'], 'a.pdf')) }];
      const done = s.handOff(win, origin, course, jobs, controller.signal);
      await jest.advanceTimersByTimeAsync(20000);
      await expect(done).resolves.toEqual({ sent: true, result: null, failed: [] });
      expect(win.close).toHaveBeenCalled();
    });

    describe('when GiesChat asks which agent', () => {
      const fromRelay = (win: object, data: unknown) => {
        const event = new MessageEvent('message', { data, origin });
        Object.defineProperty(event, 'source', { value: win });
        window.dispatchEvent(event);
      };
      const start = async (win: object, onChoosing: () => void) => {
        jest.useFakeTimers();
        const jobs = [{ name: 'a.pdf', load: () => Promise.resolve(new File(['x'], 'a.pdf')) }];
        const done = s.handOff(
          win,
          origin,
          { name: 'BADM 350', id: 350 },
          jobs,
          controller.signal,
          onChoosing,
        );
        await jest.advanceTimersByTimeAsync(0);
        fromRelay(win, { type: 'gieschat-canvas-relay-ready' });
        await jest.advanceTimersByTimeAsync(0);
        fromRelay(win, { type: 'gieschat-canvas-choosing' });
        await jest.advanceTimersByTimeAsync(0);
        return { done };
      };

      it('sends the course address, then waits past the time limit for the answer', async () => {
        const win = { ...relayWindow(), closed: false };
        const onChoosing = jest.fn();
        const { done } = await start(win, onChoosing);
        expect(win.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({ courseUrl: `${location.origin}/courses/350` }),
          origin,
        );
        expect(onChoosing).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(60000);
        expect(win.close).not.toHaveBeenCalled();
        const answer = {
          type: 'gieschat-canvas-result',
          ok: true,
          via: 'picker',
          added: ['a.pdf'],
        };
        fromRelay(win, answer);
        await expect(done).resolves.toEqual({ sent: true, result: answer, failed: [] });
      });

      it('treats a closed GiesChat window as nothing sent', async () => {
        const win = { ...relayWindow(), closed: false };
        const { done } = await start(win, jest.fn());
        win.closed = true;
        await jest.advanceTimersByTimeAsync(500);
        await expect(done).resolves.toEqual({
          sent: true,
          result: { ok: false, reason: 'closed' },
          failed: [],
        });
      });
    });
  });

  it('takes the GiesChat origin from the real script, not a named element on the Canvas page', () => {
    const script = document.createElement('script');
    script.src = 'https://gieschat.example/canvas-import.js?v=1';
    const getter = jest.spyOn(Document.prototype, 'currentScript', 'get').mockReturnValue(script);
    const embed = document.createElement('embed');
    embed.src = 'https://evil.example/x';
    // what <embed name="currentScript"> does to document in a browser
    Object.defineProperty(document, 'currentScript', { value: embed, configurable: true });
    try {
      expect(s.gieschatOrigin(document)).toBe('https://gieschat.example');
    } finally {
      delete (document as unknown as { currentScript?: unknown }).currentScript;
      getter.mockRestore();
    }
  });

  describe('resultMessage', () => {
    const blocked = { name: 'a.pdf', reason: "Canvas didn't let GiesChat download this file" };

    it('says nothing was sent when no download worked, with each reason', () => {
      const [text, tone] = s.resultMessage({ sent: false, result: null, failed: [blocked] });
      expect(text).toBe(
        "Nothing was sent to GiesChat. Couldn't download: a.pdf (Canvas didn't let GiesChat download this file). Choose Send to GiesChat to try again.",
      );
      expect(tone).toBe('err');
    });

    it('never claims items were sent when GiesChat added none', () => {
      const result = {
        ok: true,
        agentName: 'Case Coach',
        added: [],
        skipped: ['b.pdf'],
        failed: [{ name: 'c.pdf', reason: 'too large' }],
      };
      const [text, tone] = s.resultMessage({ sent: true, result, failed: [blocked] });
      expect(text).toBe(
        [
          'Nothing new was added to Case Coach.',
          'Skipped (listed twice): b.pdf',
          "Couldn't add: a.pdf (Canvas didn't let GiesChat download this file), c.pdf (too large)",
        ].join('\n'),
      );
      expect(tone).toBe('err');
    });

    it('names the documents it replaced, and any older copy it could not remove', () => {
      const result = {
        ok: true,
        via: 'picker',
        agentName: 'Case Coach',
        added: ['a.pdf', 'b.pdf'],
        replaced: ['a.pdf'],
        notReplaced: ['b.pdf'],
        skipped: [],
        failed: [],
      };
      const [text, tone] = s.resultMessage({ sent: true, result, failed: [] });
      expect(text).toBe(
        [
          'Sent 2 items to Case Coach.',
          'Replaced the older copy of: a.pdf',
          "Couldn't remove the older copy of: b.pdf. It now appears twice in GiesChat; remove the first one.",
        ].join('\n'),
      );
      expect(tone).toBe('err');
    });

    it('names an unnamed agent "your GiesChat agent"', () => {
      const result = { ok: true, agentName: '', added: ['a.pdf'], skipped: [], failed: [] };
      expect(s.resultMessage({ sent: true, result, failed: [] })).toEqual([
        'Sent 1 item to your GiesChat agent. Switch back to your GiesChat tab to see them.',
        'ok',
      ]);
    });

    it('links to the agent when the GiesChat window chose it, since no GiesChat tab is open', () => {
      const result = {
        ok: true,
        via: 'picker',
        agentId: 'agent a/1',
        agentName: 'Case Coach',
        added: ['a.pdf'],
        skipped: [],
        failed: [],
      };
      expect(
        s.resultMessage({ sent: true, result, failed: [] }, 'https://gieschat.azurewebsites.net'),
      ).toEqual([
        'Sent 1 item to Case Coach.',
        'ok',
        {
          href: 'https://gieschat.azurewebsites.net/admin?agent=agent%20a%2F1',
          text: 'Open it in GiesChat',
        },
      ]);
    });

    it('says nothing was sent when the professor cancels or closes the GiesChat window', () => {
      for (const reason of ['cancelled', 'closed']) {
        expect(s.resultMessage({ sent: true, result: { ok: false, reason }, failed: [] })).toEqual([
          'Nothing was sent. Choose Send to GiesChat to try again.',
          '',
        ]);
      }
    });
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
      'popup,width=480,height=640',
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
    expect(require('../../../../../public/canvas-import.js').CHANNEL_MESSAGES).toEqual(r.MESSAGES);
  });

  it('remembers only a course home on a trusted Canvas', () => {
    const host = 'gieschat.azurewebsites.net';
    expect(r.courseUrl('https://canvas.illinois.edu/courses/350/', host)).toBe(
      'https://canvas.illinois.edu/courses/350',
    );
    expect(r.courseUrl('https://canvas.illinois.edu/courses/350/files', host)).toBeNull();
    expect(r.courseUrl('https://evil.example/courses/350', host)).toBeNull();
    expect(r.courseUrl('javascript:alert(1)', host)).toBeNull();
    expect(r.courseUrl(undefined, host)).toBeNull();
    expect(r.courseUrl('http://localhost:3092/courses/350', host)).toBeNull();
    expect(r.courseUrl('http://localhost:3092/courses/350', 'localhost')).toBe(
      'http://localhost:3092/courses/350',
    );
  });

  it('leaves out agents the caller only collaborates on, since their edits go through a draft', () => {
    const rows = [
      { agent_id: 'own', isAuthor: true, isCoAdmin: false, isCollaborator: false },
      { agent_id: 'co', isAuthor: false, isCoAdmin: true, isCollaborator: false },
      { agent_id: 'shared', isAuthor: false, isCoAdmin: false, isCollaborator: false },
      { agent_id: 'draft', isAuthor: false, isCoAdmin: false, isCollaborator: true },
    ];
    expect(r.editableAgents(rows).map((row: { agent_id: string }) => row.agent_id)).toEqual([
      'own',
      'co',
      'shared',
    ]);
  });

  it('replaces names already on the agent, skips a name sent twice, and fills only the room left', () => {
    const existing = [
      ...Array.from({ length: r.DOCUMENT_LIMIT - 1 }, (_, i) => ({ filename: `doc${i}.pdf` })),
      { filename: 'site.md', metadata: { sourceUrl: 'https://example.edu' } },
    ];
    const incoming = ['doc1.pdf', 'new.pdf', 'new.pdf', 'more.pdf'].map(
      (name) => new File(['x'], name),
    );
    const plan = r.planUpload(incoming, existing);
    expect(plan.accepted.map((file: File) => file.name)).toEqual(['doc1.pdf', 'new.pdf']);
    expect([...plan.older.entries()]).toEqual([['doc1.pdf', [existing[1]]]]);
    expect(plan.skipped).toEqual(['new.pdf']);
    expect(plan.failed).toEqual([
      {
        name: 'more.pdf',
        reason: expect.stringContaining("this agent's document limit is reached"),
      },
    ]);
  });

  describe('relay()', () => {
    class MemoryChannel {
      static open: MemoryChannel[] = [];
      sent: unknown[] = [];
      closed = false;
      onmessage: ((event: { data: unknown }) => void) | null = null;

      constructor(readonly name: string) {
        MemoryChannel.open.push(this);
      }

      postMessage(data: unknown) {
        this.sent.push(data);
      }

      close() {
        this.closed = true;
      }
    }

    type Reply = { ok?: boolean; status?: number; body?: unknown };
    const canvas = 'https://canvas.illinois.edu';
    const markup = (() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { readFileSync } = require('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { join } = require('path');
      const html: string = readFileSync(
        join(__dirname, '../../../../../public/canvas-relay.html'),
        'utf8',
      );
      return html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('<script'));
    })();
    const files = [new File(['x'], 'a.pdf'), new File(['x'], 'b.pdf'), new File(['x'], 'c.pdf')];
    const filesMessage = {
      type: 'gieschat-canvas-files',
      course: 'BADM 350',
      courseUrl: `${canvas}/courses/350`,
      files,
    };
    const agents = [
      {
        agent_id: 'agent_a',
        name: 'Case Coach',
        course: 'BADM 350',
        isAuthor: true,
        isCoAdmin: false,
        isCollaborator: false,
      },
      {
        agent_id: 'agent_b',
        name: 'Somebody else',
        course: null,
        isAuthor: false,
        isCoAdmin: false,
        isCollaborator: true,
      },
    ];
    let posted: [unknown, string][];
    let replies: Record<string, Reply>;
    let calls: { url: string; init: RequestInit }[];
    const opener = { postMessage: (msg: unknown, origin: string) => posted.push([msg, origin]) };
    const send = (data: unknown, origin: string, source: unknown = opener) => {
      const event = new MessageEvent('message', { data, origin });
      Object.defineProperty(event, 'source', { value: source });
      window.dispatchEvent(event);
    };
    const callKey = (url: string, init: RequestInit) => {
      if (url !== '/api/files') {
        return url;
      }
      if (init.method === 'DELETE') {
        return 'detach';
      }
      return `upload:${((init.body as FormData).get('file') as File).name}`;
    };
    const fakeFetch = (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      const key = callKey(url, init);
      const { ok = true, status = 200, body = {} } = replies[key] ?? {};
      return Promise.resolve({
        ok,
        status,
        json: () =>
          body === 'text' ? Promise.reject(new SyntaxError('not JSON')) : Promise.resolve(body),
      });
    };
    const flush = () => jest.advanceTimersByTimeAsync(20);
    const visible = () =>
      [...document.querySelectorAll<HTMLElement>('[data-state]')]
        .filter((section) => !section.hidden)
        .map((section) => section.dataset.state);
    const said = () => document.getElementById('msg')?.textContent;
    const toPicker = async () => {
      r.relay({ fetch: fakeFetch });
      send(filesMessage, canvas);
      await jest.advanceTimersByTimeAsync(r.ACK_TIMEOUT_MS);
      await flush();
    };

    beforeEach(() => {
      jest.useFakeTimers();
      posted = [];
      calls = [];
      replies = {
        '/api/auth/refresh': { body: { token: 'tok' } },
        '/api/admin/usage/agents': { body: { agents } },
        '/api/files/agent/agent_a': {
          body: [
            {
              file_id: 'old-b',
              filename: 'b.pdf',
              filepath: 'document_parser',
              source: 'text',
              embedded: false,
            },
          ],
        },
        'upload:c.pdf': { ok: false, status: 400, body: { message: 'File type not supported' } },
      };
      MemoryChannel.open = [];
      localStorage.clear();
      document.body.innerHTML = markup;
      Object.defineProperty(window, 'opener', { value: opener, configurable: true });
      Object.defineProperty(window, 'BroadcastChannel', {
        value: MemoryChannel,
        configurable: true,
        writable: true,
      });
      jest.spyOn(window, 'close').mockImplementation(() => undefined);
    });

    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('forwards files only from Canvas and the opener, reports the result, and remembers the course', () => {
      r.relay({ fetch: fakeFetch });
      jest.advanceTimersByTime(20);
      expect(said()).toBe('Waiting for files from Canvas…');
      expect(posted).toContainEqual([{ type: 'gieschat-canvas-relay-ready' }, canvas]);

      send(filesMessage, 'https://canvas.illinois.edu.evil.com');
      send(filesMessage, canvas, {});
      expect(MemoryChannel.open).toHaveLength(0);

      send(filesMessage, canvas);
      const [channel] = MemoryChannel.open;
      expect(channel.name).toBe('gieschat-canvas-import');
      expect(channel.sent).toEqual([
        { type: 'files', id: expect.any(String), course: 'BADM 350', files },
      ]);
      const { id } = channel.sent[0] as { id: string };
      const reply = { agentName: 'Case Coach', added: ['a.pdf'], skipped: [], failed: [] };
      posted = [];

      channel.onmessage?.({ data: { type: 'result', id: 'other', ...reply } });
      expect(posted).toEqual([]);

      channel.onmessage?.({ data: { type: 'result', id, ...reply } });
      expect(posted).toEqual([
        [{ ...reply, id, type: 'gieschat-canvas-result', ok: true }, canvas],
      ]);
      expect(channel.closed).toBe(true);
      expect(window.close).toHaveBeenCalled();
      expect(JSON.parse(localStorage.getItem(r.MEMORY_KEY) ?? '{}')).toEqual({
        courseUrl: `${canvas}/courses/350`,
        course: 'BADM 350',
      });
      expect(calls).toEqual([]);
    });

    it('asks which agent when no GiesChat tab answers, then adds the files itself', async () => {
      await toPicker();
      expect(posted).toContainEqual([{ type: 'gieschat-canvas-choosing' }, canvas]);
      expect(visible()).toEqual(['pick']);
      expect(document.activeElement?.textContent).toBe('Which agent should these go to?');
      const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="agent"]')];
      expect(radios.map((radio) => [radio.value, radio.checked])).toEqual([['agent_a', true]]);
      expect(radios[0].closest('label')?.textContent).toBe('Case Coach, BADM 350');
      expect(document.getElementById('add')?.textContent).toBe('Add 3 items');

      posted = [];
      document.getElementById('pick')?.dispatchEvent(new Event('submit', { cancelable: true }));
      await flush();

      expect(posted).toEqual([
        [
          {
            type: 'gieschat-canvas-result',
            ok: true,
            via: 'picker',
            agentId: 'agent_a',
            agentName: 'Case Coach',
            added: ['a.pdf', 'b.pdf'],
            replaced: ['b.pdf'],
            notReplaced: [],
            skipped: [],
            failed: [{ name: 'c.pdf', reason: 'File type not supported' }],
          },
          canvas,
        ],
      ]);
      expect(visible()).toEqual(['done']);
      expect(document.activeElement?.textContent).toBe('Added 2 of 3 items to Case Coach');
      expect(document.getElementById('outcome')?.textContent).toContain(
        'Replaced the older copy ofb.pdf',
      );
      expect(document.getElementById('outcome')?.className).toBe('box warn');
      expect(document.getElementById('open-agent')?.getAttribute('href')).toBe(
        '/admin?agent=agent_a',
      );
      expect(JSON.parse(localStorage.getItem(r.MEMORY_KEY) ?? '{}')).toMatchObject({
        courseUrl: `${canvas}/courses/350`,
        agentId: 'agent_a',
      });

      const uploads = calls.filter(
        (call) => call.url === '/api/files' && call.init.method !== 'DELETE',
      );
      expect(uploads).toHaveLength(3);
      const detach = calls.filter((call) => call.init.method === 'DELETE');
      expect(detach).toHaveLength(1);
      expect(JSON.parse(detach[0].init.body as string)).toEqual({
        agent_id: 'agent_a',
        tool_resource: 'context',
        files: [{ file_id: 'old-b', filepath: 'document_parser', source: 'text', embedded: false }],
      });
      const form = uploads[0].init.body as FormData;
      expect([form.get('agent_id'), form.get('tool_resource')]).toEqual(['agent_a', 'context']);
      expect((uploads[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
      expect(window.close).not.toHaveBeenCalled();
    });

    it('keeps the older copy when its new copy fails, and says so when removing it fails', async () => {
      replies['upload:a.pdf'] = { ok: false, status: 400, body: { message: 'too large' } };
      replies['/api/files/agent/agent_a'] = {
        body: ['a.pdf', 'b.pdf'].map((filename) => ({
          file_id: `old-${filename}`,
          filename,
          filepath: 'document_parser',
          source: 'text',
          embedded: false,
        })),
      };
      replies.detach = { ok: false, status: 500, body: { message: 'boom' } };
      await toPicker();
      posted = [];
      document.getElementById('pick')?.dispatchEvent(new Event('submit', { cancelable: true }));
      await flush();
      const detach = calls.filter((call) => call.init.method === 'DELETE');
      expect(JSON.parse(detach[0].init.body as string).files).toEqual([
        { file_id: 'old-b.pdf', filepath: 'document_parser', source: 'text', embedded: false },
      ]);
      expect(posted[0][0]).toMatchObject({
        added: ['b.pdf'],
        replaced: [],
        notReplaced: ['b.pdf'],
      });
      expect(document.getElementById('outcome')?.className).toBe('box warn');
      expect(document.getElementById('outcome')?.textContent).toContain('b.pdf');
    });

    it('asks the professor to sign in, and says so when Try again finds them still signed out', async () => {
      replies['/api/auth/refresh'] = { body: 'text' };
      await toPicker();
      expect(visible()).toEqual(['signedout']);
      expect(document.activeElement?.textContent).toBe('Sign in to choose an agent');

      const retry = document.querySelector<HTMLButtonElement>(
        '[data-state="signedout"] [data-retry]',
      );
      retry?.focus();
      retry?.click();
      await flush();
      expect(visible()).toEqual(['signedout']);
      expect(document.activeElement).toBe(retry);
      expect(said()).toMatch(/^Still signed out/);

      replies['/api/auth/refresh'] = { body: { token: 'tok' } };
      retry?.click();
      await flush();
      expect(visible()).toEqual(['pick']);
    });

    it('says GiesChat could not be reached when the agent list fails', async () => {
      replies['/api/admin/usage/agents'] = { ok: false, status: 500 };
      await toPicker();
      expect(visible()).toEqual(['error']);
    });

    it('tells Canvas nothing was sent when the professor cancels', async () => {
      await toPicker();
      posted = [];
      document.querySelector<HTMLButtonElement>('[data-state="pick"] [data-cancel]')?.click();
      expect(posted).toEqual([
        [{ type: 'gieschat-canvas-result', ok: false, reason: 'cancelled' }, canvas],
      ]);
      expect(window.close).toHaveBeenCalled();
    });

    it('offers to create an agent when the professor has none they can edit', async () => {
      replies['/api/admin/usage/agents'] = { body: { agents: [agents[1]] } };
      await toPicker();
      expect(visible()).toEqual(['noagents']);
    });
  });
});
