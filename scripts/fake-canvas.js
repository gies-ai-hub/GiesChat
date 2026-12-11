#!/usr/bin/env node
/* Fake Canvas for testing Import from Canvas locally: one course with four modules, the Canvas API
   endpoints canvas-import.js reads, and a separate storage host that file downloads redirect to
   (like Canvas's inst-fs). The relay accepts http://localhost:3092 only when it runs on localhost.

   node scripts/fake-canvas.js   →  http://localhost:3092/courses/350
   Then in GiesChat (http://localhost:3090 or 3091) open an agent → Add → From Canvas, drag the
   Send to GiesChat button to the bookmarks bar, and click it on the course page. */
const http = require('http');
const zlib = require('zlib');

const CANVAS = 3092;
const STORAGE = 3093;
const base = `http://localhost:${CANVAS}`;
const COURSE = {
  id: 350,
  name: 'BADM 350: Business Strategy (Fall 2026)',
  course_code: 'BADM 350',
};
const PAGE_SIZE = 4; // ponytail: real Canvas caps per_page at 100; 4 makes the 15 files span 4 pages

function pdf(lines) {
  const text = lines
    .map((l, i) => `BT /F1 12 Tf 72 ${720 - i * 18} Td (${l.replace(/[()\\]/g, '\\$&')}) Tj ET`)
    .join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const offset = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const n = Buffer.from(name);
    const data = Buffer.from(text);
    const crc = zlib.crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x21, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(n.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, n, data);
    central.push(entry, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

function docx(paragraphs) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zip([
    [
      '[Content_Types].xml',
      `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ],
    [
      '_rels/.rels',
      `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ],
    [
      'word/document.xml',
      `${xml}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
        .map((p) => `<w:p><w:r><w:t>${esc(p)}</w:t></w:r></w:p>`)
        .join('')}</w:body></w:document>`,
    ],
  ]);
}

const FOLDER = { root: 1, week: 2, solutions: 3, drafts: 4 };
const FOLDERS = [
  { id: FOLDER.root, name: 'course files', parent_folder_id: null },
  { id: FOLDER.week, name: 'Week materials', parent_folder_id: FOLDER.root },
  { id: FOLDER.solutions, name: 'Solutions', parent_folder_id: FOLDER.root, hidden: true },
  { id: FOLDER.drafts, name: 'Drafts', parent_folder_id: FOLDER.solutions },
].map((f) => ({ hidden: false, locked: false, lock_at: null, unlock_at: null, ...f }));

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const file = (id, display_name, type, bytes, extra = {}) => ({
  id,
  display_name,
  'content-type': type,
  bytes,
  ...extra,
});

const FILES = [
  file(
    101,
    'Syllabus - BADM 350 Fall 2026.pdf',
    PDF,
    pdf([
      'BADM 350: Business Strategy, Fall 2026',
      'Grading: industry analysis memo 25%, Netflix case memo 35%, final exam 30%, participation 10%.',
      'Late work loses 10% per day. Office hours: Tuesdays 2-4 pm, BIF 3021.',
    ]),
  ),
  file(
    102,
    'Week 1 slides - Competitive forces.pdf',
    PDF,
    pdf([
      "Week 1: Porter's Five Forces",
      'Rivalry, threat of entry, supplier power, buyer power, substitutes.',
      'Airlines: high rivalry and buyer power explain thin margins.',
    ]),
  ),
  file(
    103,
    'Case memo rubric.docx',
    DOCX,
    docx([
      'Case memo rubric (100 points)',
      'Problem definition, 20 points: states the strategic question in one paragraph.',
      'Analysis, 40 points: uses at least two frameworks from class with evidence from the case.',
      'Recommendation, 30 points: specific, feasible, and tied to the analysis.',
      'Writing, 10 points: two pages maximum, headings, no spelling errors.',
    ]),
  ),
  file(
    104,
    'Netflix case data.csv',
    'text/csv',
    Buffer.from(
      'year,subscribers_millions,revenue_billion_usd,content_spend_billion_usd\n2019,167,20.2,13.9\n2020,204,25.0,11.8\n2021,222,29.7,17.0\n2022,231,31.6,16.7\n',
    ),
  ),
  file(105, 'Week 2 lecture recording.mp4', 'video/mp4', Buffer.alloc(2048)),
  file(106, 'Five forces diagram.png', 'image/png', Buffer.alloc(512)),
  file(107, 'Week 2 slides - Netflix.pdf', PDF, null), // storage answers 404: one failed download
  file(
    108,
    'Midterm answer key.pdf',
    PDF,
    pdf(['Midterm answer key', 'Q1: B. Q2: D. Q3: buyer power.']), // visible: only its unpublished module hides it
  ),
  file(109, 'Final exam solutions.docx', DOCX, docx(['Final exam solutions']), { locked: true }),
  file(
    110,
    'Problem set 2 solutions.pdf',
    PDF,
    pdf(['Problem set 2 solutions', '1. Buyer power is high: switching costs are near zero.']),
    { folder_id: FOLDER.drafts }, // hidden only because Drafts sits inside the hidden Solutions folder
  ),
  file(
    111,
    'Case debrief notes.pdf',
    PDF,
    pdf(['Netflix case debrief', 'Most memos missed the ad tier as a pricing lever.']),
    { unlock_at: new Date(Date.now() + 30 * 86400000).toISOString() },
  ),
  file(
    112,
    'Fall 2024 syllabus.pdf',
    PDF,
    pdf(['BADM 350: Business Strategy, Fall 2024', 'Grading: two case memos 50%, final exam 40%.']),
  ),
  file(
    113,
    'Old case - Blockbuster.pdf',
    PDF,
    pdf(['Blockbuster case (2019 edition)', 'Why did late fees become a strategic liability?']),
  ),
  file(
    114,
    'Spring 2025 exam key.docx',
    DOCX,
    docx(['Spring 2025 final exam key', 'Q1: threat of substitutes. Q2: network effects.']),
  ),
  file(
    115,
    'Week 4 slides - Platforms.pdf',
    PDF,
    pdf([
      'Week 4: Platforms and network effects',
      'Uber vs. Lyft: multi-homing weakens network effects.',
    ]),
  ),
].map((f) => ({
  folder_id: FOLDER.week,
  ...f,
  filename: f.display_name,
  size: f.bytes ? f.bytes.length : 48213,
  url: `${base}/files/${f.id}/download?download_frd=1&verifier=fake`,
  hidden: Boolean(f.hidden),
  locked: Boolean(f.locked),
}));

const PAGES = [
  {
    url: 'porters-five-forces-reading-guide',
    title: "Porter's Five Forces: reading guide",
    body: '<p>Read <em>The Five Competitive Forces That Shape Strategy</em> before Week 1.</p><ul><li>Which force matters most for airlines?</li><li>Why do high fixed costs intensify rivalry?</li></ul>',
  },
  {
    url: 'netflix-case-discussion-questions',
    title: 'Netflix case: discussion questions',
    body: '<ol><li>Is content spending a moat or a treadmill?</li><li>How did the ad tier change buyer power?</li></ol>',
  },
  {
    url: 'office-hours',
    title: 'Office hours and contacts',
    body: '<p>Tuesdays 2-4 pm in BIF 3021, or by appointment.</p>',
  },
  {
    url: 'exam-review-draft',
    title: 'Exam review (draft)',
    body: '<p>Draft: answers to the review questions.</p>',
    published: false,
  },
].map((p, i) => ({ published: true, updated_at: `2026-11-${10 + i}T15:00:00Z`, ...p }));

const ASSIGNMENTS = [
  {
    id: 201,
    name: 'Industry analysis memo',
    due_at: '2027-01-29T23:59:00Z',
    points_possible: 50,
    description: '<p>Pick one industry and apply the five forces. Two pages.</p>',
  },
  {
    id: 202,
    name: 'Case memo: Netflix',
    due_at: '2027-02-12T23:59:00Z',
    points_possible: 100,
    description: '<p>Answer the case question using the rubric. Submit as PDF.</p>',
  },
  { id: 203, name: 'Participation', due_at: null, points_possible: 10, description: '' },
  {
    id: 204,
    name: 'Final exam',
    due_at: '2027-05-08T15:00:00Z',
    points_possible: 200,
    description: '<p>Closed book.</p>',
    published: false,
  },
].map((a) => ({ published: true, ...a }));

function moduleItem(ref, position, moduleId) {
  const [kind, key] = ref.split(':');
  const item = { id: moduleId * 100 + position, module_id: moduleId, position, published: true };
  if (kind === 'file') {
    const f = FILES.find((x) => String(x.id) === key);
    return { ...item, type: 'File', content_id: f.id, title: f.display_name };
  }
  if (kind === 'page') {
    const p = PAGES.find((x) => x.url === key);
    return { ...item, type: 'Page', page_url: p.url, title: p.title, published: p.published };
  }
  if (kind === 'assignment') {
    const a = ASSIGNMENTS.find((x) => String(x.id) === key);
    return { ...item, type: 'Assignment', content_id: a.id, title: a.name, published: a.published };
  }
  return { ...item, type: kind, title: key }; // Quiz, ExternalUrl, SubHeader: counted or skipped
}

const LARGE_MODULE = 2; // ponytail: Canvas leaves items out of large modules; Week 2 stands in for one
const MODULES = [
  {
    name: 'Week 1: Competitive forces',
    items: [
      'SubHeader:Before class',
      'file:101',
      'file:102',
      'page:porters-five-forces-reading-guide',
      'assignment:201',
      'Quiz:Week 1 quiz: five forces',
    ],
  },
  {
    name: 'Week 2: Case, Netflix',
    items: [
      'file:103',
      'file:104',
      'file:105',
      'file:107',
      'page:netflix-case-discussion-questions',
      'assignment:202',
      'ExternalUrl:Netflix investor letters',
    ],
  },
  {
    name: 'Week 4: Coming soon',
    unlock_at: new Date(Date.now() + 20 * 86400000).toISOString(),
    items: ['file:115'],
  },
  { name: 'Exam prep', published: false, items: ['file:108', 'page:exam-review-draft'] },
].map((m, i) => ({
  id: i + 1,
  position: i + 1,
  published: true,
  unlock_at: null,
  ...m,
  items_count: m.items.length,
  items: m.items.map((ref, j) => moduleItem(ref, j + 1, i + 1)),
}));

// The course menu of a real Illinois course; true = hidden from students (the eye in Canvas).
const TABS = [
  ['home', 'Home'],
  ['announcements', 'Announcements', true],
  ['syllabus', 'Syllabus'],
  ['modules', 'Modules'],
  ['context_external_tool_101', 'Coursera MOOC'],
  ['context_external_tool_102', 'McGraw-Hill Connect'],
  ['assignments', 'Assignments'],
  ['discussions', 'Discussions'],
  ['context_external_tool_103', 'Course Gallery - Kaltura at Illinois'],
  ['context_external_tool_104', 'Pope Tech Accessibility', true],
  ['collaborations', 'Collaborations', true],
  ['quizzes', 'Quizzes', true],
  ['files', 'Files', true],
  ['outcomes', 'Outcomes', true],
  ['pages', 'Pages', true],
  ['rubrics', 'Rubrics', true],
  ['people', 'People', true],
  ['settings', 'Settings'],
].map(([id, label, hidden], i) => ({
  id,
  label,
  position: i + 1,
  type: id.startsWith('context_') ? 'external' : 'internal',
  visibility: hidden ? 'admins' : 'public',
  ...(hidden && { hidden: true }),
}));

const SYLLABUS =
  '<h2>BADM 350: Business Strategy</h2><p>Tuesdays and Thursdays, 9:30-10:50 am, BIF 2007.</p><p>Grading: two case memos 50%, final exam 40%, participation 10%.</p>';

// Announcements and discussions share Canvas's discussion_topics endpoint.
const TOPICS = [
  {
    id: 401,
    title: 'Welcome to BADM 350',
    message: '<p>Read the syllabus and the Week 1 reading guide before our first class.</p>',
    posted_at: '2026-08-26T14:00:00Z',
    announcement: true,
  },
  {
    id: 402,
    title: 'Case memo due Friday',
    message: '<p>The Netflix case memo is due Friday at 11:59 pm. Use the rubric in Week 2.</p>',
    posted_at: '2026-10-07T14:00:00Z',
    announcement: true,
  },
  {
    id: 403,
    title: 'Final exam logistics',
    message: '<p>The final is in BIF 1001. Bring a calculator.</p>',
    posted_at: null,
    delayed_post_at: new Date(Date.now() + 5 * 86400000).toISOString(), // scheduled: hidden
    announcement: true,
  },
  {
    id: 411,
    title: 'Which force matters most for airlines?',
    message: '<p>Pick one of the five forces and argue it shapes airline profits most.</p>',
    posted_at: '2026-09-01T14:00:00Z',
    discussion_subentry_count: 41,
  },
  {
    id: 412,
    title: 'Is the ad tier a pricing lever?',
    message: '<p>Use the Netflix case data to argue for or against.</p>',
    posted_at: '2026-10-01T14:00:00Z',
    discussion_subentry_count: 38,
  },
  {
    id: 413,
    title: 'When does multi-homing win?',
    message: '<p>Draft prompt for Week 4.</p>',
    posted_at: null,
    published: false,
    discussion_subentry_count: 0,
  },
].map((t) => ({ published: true, ...t }));

function json(res, body, { prefix = false, link } = {}) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    ...(link && { Link: link }),
  });
  res.end((prefix ? 'while(1);' : '') + JSON.stringify(body));
}

function paged(res, url, list) {
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const size = Math.min(PAGE_SIZE, Number(url.searchParams.get('per_page')) || 10);
  const last = Math.max(1, Math.ceil(list.length / size));
  const at = (p, rel) => {
    const query = new URLSearchParams(url.searchParams); // keeps include[]=items on every page
    query.set('page', p);
    query.set('per_page', size);
    return `<${base}${url.pathname}?${query}>; rel="${rel}"`;
  };
  const links = [
    at(page, 'current'),
    page < last && at(page + 1, 'next'),
    at(1, 'first'),
    at(last, 'last'),
  ];
  json(res, list.slice((page - 1) * size, page * size), { link: links.filter(Boolean).join(',') });
}

const shell = (
  title,
  body,
) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:0;color:#2d3b45}header{background:#394b58;color:#fff;padding:10px 24px}
header b{font-weight:600}main{max-width:820px;margin:24px auto;padding:0 24px}.note{background:#fff7e0;border:1px solid #e8c36a;padding:8px 12px;border-radius:6px}
section{border:1px solid #c7cdd1;border-radius:6px;margin:16px 0}section h2{margin:0;padding:10px 14px;background:#f5f5f5;font-size:16px}
li{padding:6px 14px;border-top:1px solid #e8eaec;list-style:none}ul{margin:0;padding:0}small{color:#6b7780}</style></head>
<body><header><b>Fake Canvas</b> (local test server, not Instructure)</header><main>${body}</main></body></html>`;

function coursePage() {
  const label = (item) => {
    const f = item.type === 'File' && FILES.find((x) => x.id === item.content_id);
    const kind = f ? '' : item.type;
    const unpublished = item.published === false ? ' (unpublished)' : '';
    const broken = f && !f.bytes ? ' (storage answers 404: tests a failed download)' : '';
    return `${item.title} <small>${kind}${unpublished}${broken}</small>`;
  };
  const heading = (m) =>
    `${m.name}${m.published ? '' : ' <small>(Unpublished module)</small>'}${
      m.unlock_at ? ` <small>(Unlocks ${m.unlock_at.slice(0, 10)})</small>` : ''
    }`;
  return shell(
    COURSE.course_code,
    `<h1>${COURSE.name}</h1>
<p class="note">Choose <b>Send to GiesChat</b> in your bookmarks bar. The course menu matches a real Illinois course: Announcements, Files and Pages are hidden from students. There is a syllabus, three announcements (one scheduled) and three discussion prompts (one unpublished). Exam prep is an unpublished module, so its answer key is hidden only by the module; Week 4 unlocks in 20 days. Not in any module: a locked solutions file, problem set solutions in a visible Drafts folder inside the hidden Solutions folder, case debrief notes that unlock in 30 days, a Page, two assignments (one unpublished), and three copies from earlier semesters.</p>
${MODULES.map((m) => `<section><h2>${heading(m)}</h2><ul>${m.items.map((i) => `<li>${label(i)}</li>`).join('')}</ul></section>`).join('')}`,
  );
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, base);
    const path = url.pathname.replace(/\/$/, '');
    const api = `/api/v1/courses/${COURSE.id}`;
    const fileDownload = /^\/files\/(\d+)\/download$/.exec(path);
    const page = new RegExp(`^${api}/pages/(.+)$`).exec(path);
    const moduleItems = new RegExp(`^${api}/modules/(\\d+)/items$`).exec(path);
    if (path === '' || path === '/dashboard') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(
        shell(
          'Dashboard',
          `<h1>Dashboard</h1><p>Not a course page: the bookmark should say to open a course first.</p><p><a href="/courses/${COURSE.id}">${COURSE.name}</a></p>`,
        ),
      );
    }
    if (path === `/courses/${COURSE.id}`) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(coursePage());
    }
    if (path === api) {
      const withSyllabus = url.searchParams.getAll('include[]').includes('syllabus_body');
      return json(res, withSyllabus ? { ...COURSE, syllabus_body: SYLLABUS } : COURSE);
    }
    if (path === `${api}/discussion_topics`) {
      const announcements = url.searchParams.get('only_announcements') === 'true';
      return paged(
        res,
        url,
        TOPICS.filter((t) => Boolean(t.announcement) === announcements).map(
          ({ announcement: _a, ...t }) => t,
        ),
      );
    }
    if (path === `${api}/files`) {
      return paged(
        res,
        url,
        FILES.map(({ bytes: _bytes, ...f }) => f),
      );
    }
    if (path === `${api}/folders`) {
      return paged(res, url, FOLDERS);
    }
    if (path === `${api}/modules`) {
      const withItems = url.searchParams.getAll('include[]').includes('items');
      return paged(
        res,
        url,
        MODULES.map(({ items, ...m }) =>
          withItems && m.id !== LARGE_MODULE ? { ...m, items } : m,
        ),
      );
    }
    if (moduleItems) {
      const found = MODULES.find((m) => String(m.id) === moduleItems[1]);
      return found ? paged(res, url, found.items) : (res.writeHead(404), res.end());
    }
    if (path === `${api}/tabs`) {
      return json(res, TABS);
    }
    if (path === `${api}/pages`) {
      return paged(
        res,
        url,
        PAGES.map(({ body: _body, ...p }) => p),
      );
    }
    if (page) {
      const found = PAGES.find((p) => p.url === decodeURIComponent(page[1]));
      return found ? json(res, found) : (res.writeHead(404), res.end());
    }
    if (path === `${api}/assignments`) {
      return json(res, ASSIGNMENTS, { prefix: true });
    }
    if (fileDownload) {
      res.writeHead(302, {
        Location: `http://localhost:${STORAGE}/blob/${fileDownload[1]}?token=fake`,
      });
      return res.end();
    }
    res.writeHead(404);
    res.end();
  })
  .listen(CANVAS, () => console.log(`Fake Canvas: ${base}/courses/${COURSE.id}`));

http
  .createServer((req, res) => {
    const id = /^\/blob\/(\d+)/.exec(req.url)?.[1];
    const found = FILES.find((f) => String(f.id) === id && f.bytes);
    const cors = {
      'Access-Control-Allow-Origin': req.headers.origin || base,
      'Access-Control-Allow-Credentials': 'true',
      Vary: 'Origin',
    };
    if (!found) {
      res.writeHead(404, cors);
      return res.end();
    }
    res.writeHead(200, {
      ...cors,
      'Content-Type': found['content-type'],
      'Content-Length': found.bytes.length,
    });
    res.end(found.bytes);
  })
  .listen(STORAGE, () => console.log(`Fake file storage: http://localhost:${STORAGE}`));
