/* Send to GiesChat: loaded onto a Canvas course page by the bookmark. Reads the course with the
   professor's own Canvas login (GET only), lets them pick items, and hands the files to GiesChat. */
(function () {
  'use strict';

  const CHANNEL_MESSAGES = {
    relayReady: 'gieschat-canvas-relay-ready',
    files: 'gieschat-canvas-files',
    result: 'gieschat-canvas-result',
    choosing: 'gieschat-canvas-choosing',
  };
  const READABLE = new Set('pdf doc docx pptx xls xlsx csv txt md html htm odt odp ods'.split(' '));
  const TIME_ZONE = 'America/Chicago';
  const GENERIC_TYPES = new Set(['', 'unknown/unknown', 'application/octet-stream']);
  const BLOCKED = "Canvas didn't let GiesChat download this file";

  function parseCanvasJson(text) {
    return JSON.parse(text.replace(/^while\(1\);/, ''));
  }

  function nextLink(linkHeader) {
    const match = /<([^>]+)>;\s*rel="next"/.exec(linkHeader || '');
    return match ? match[1] : null;
  }

  async function fetchAll(url, fetchPage) {
    const all = [];
    for (let next = url; next; ) {
      const page = await fetchPage(next);
      all.push(...page.items);
      next = nextLink(page.link);
    }
    return all;
  }

  function courseIdFrom(pathname) {
    const match = /^\/courses\/(\d+)(\/|$)/.exec(pathname);
    return match ? match[1] : null;
  }

  function extensionOf(name) {
    const match = /\.([a-z0-9]+)$/i.exec(name);
    return match ? match[1].toLowerCase() : '';
  }

  function isReadableFile(file) {
    return READABLE.has(extensionOf(file.display_name));
  }

  function isClosed(x, now) {
    return Boolean(
      x.hidden ||
        x.locked ||
        (x.unlock_at && new Date(x.unlock_at) > now) ||
        (x.lock_at && new Date(x.lock_at) < now),
    );
  }

  /** foldersById: the course's folders by id, empty when Canvas didn't list them. */
  function isHidden(kind, item, foldersById, now) {
    if (kind !== 'file') {
      return (
        item.published === false ||
        Boolean(item.delayed_post_at && new Date(item.delayed_post_at) > now)
      );
    }
    if (item.hidden_for_user || isClosed(item, now)) {
      return true;
    }
    for (
      let folder = foldersById.get(item.folder_id);
      folder;
      folder = foldersById.get(folder.parent_folder_id)
    ) {
      if (isClosed(folder, now)) {
        return true;
      }
    }
    return false;
  }

  function fileType(contentType, name) {
    if (!GENERIC_TYPES.has(contentType || '')) {
      return contentType;
    }
    // ponytail: GiesChat infers the other readable types from the extension, but not PDF
    return extensionOf(name) === 'pdf' ? 'application/pdf' : '';
  }

  const MODULE_ITEM_KINDS = { File: 'file', Page: 'page', Assignment: 'assignment' };
  const MODULE_KINDS = new Set(Object.values(MODULE_ITEM_KINDS));
  const NOT_SHOWN = {
    Quiz: 'quiz',
    Discussion: 'discussion',
    ExternalUrl: 'link',
    ExternalTool: 'tool',
  };

  /** Rows per module (each item once, module rules on top of isItemHidden), plus readable items
      in no module. Null when the course has no modules, so the caller keeps the type layout.
      A hidden row's reason: 'item' (its own rules), 'module', or 'tab' (an item in no module while
      the tab students would browse it through is hidden). */
  function groupByModule({
    modules,
    files,
    pages,
    assignments,
    isItemHidden,
    now,
    hiddenTabKinds = new Set(),
  }) {
    if (!modules || !modules.length) {
      return null;
    }
    const byPosition = (a, b) => a.position - b.position;
    const find = {
      file: new Map((files || []).map((f) => [f.id, f])),
      page: new Map((pages || []).map((p) => [p.url, p])),
      assignment: new Map((assignments || []).map((a) => [a.id, a])),
    };
    const placed = new Map();
    const inModules = { Quiz: new Set(), Discussion: new Set() };
    const sections = [...modules].sort(byPosition).map((mod) => {
      const opens = mod.unlock_at && new Date(mod.unlock_at) > now ? mod.unlock_at : null;
      const closed = mod.published === false || Boolean(opens);
      const section = {
        id: mod.id,
        name: mod.name,
        unpublished: mod.published === false,
        opens,
        rows: [],
        notShown: { quiz: 0, discussion: 0, link: 0, tool: 0, unreadable: 0 },
      };
      [...(mod.items || [])].sort(byPosition).forEach((entry) => {
        if (NOT_SHOWN[entry.type]) {
          section.notShown[NOT_SHOWN[entry.type]] += 1;
          if (entry.content_id != null) {
            inModules[entry.type]?.add(entry.content_id);
          }
          return;
        }
        const kind = MODULE_ITEM_KINDS[entry.type];
        const item = kind && find[kind].get(kind === 'page' ? entry.page_url : entry.content_id);
        if (!item) {
          return; // a SubHeader, or something Canvas didn't list
        }
        if (kind === 'file' && !isReadableFile(item)) {
          section.notShown.unreadable += 1;
          return;
        }
        const reason = isItemHidden(kind, item)
          ? 'item'
          : closed || entry.published === false
            ? 'module'
            : null;
        const hidden = Boolean(reason);
        const seen = placed.get(item);
        if (seen && (hidden || !seen.row.hidden)) {
          return;
        }
        if (seen) {
          seen.section.rows.splice(seen.section.rows.indexOf(seen.row), 1);
        }
        const row = { kind, item, hidden, reason };
        placed.set(item, { row, section });
        section.rows.push(row);
      });
      return section;
    });
    // Canvas also lists classic quizzes and graded discussions under /assignments
    const heldAsQuizOrTopic = (a) =>
      inModules.Quiz.has(a.quiz_id) || inModules.Discussion.has(a.discussion_topic?.id);
    const rows = [
      ...(files || []).filter(isReadableFile).map((item) => ['file', item]),
      ...(pages || []).map((item) => ['page', item]),
      ...(assignments || [])
        .filter((a) => !heldAsQuizOrTopic(a))
        .map((item) => ['assignment', item]),
    ]
      .filter(([, item]) => !placed.has(item))
      .map(([kind, item]) => {
        const reason = isItemHidden(kind, item) ? 'item' : hiddenTabKinds.has(kind) ? 'tab' : null;
        return { kind, item, hidden: Boolean(reason), reason };
      });
    return { sections, loose: { rows } };
  }

  /** Course tabs this script reads, by Canvas tab id, with the kind of item each holds. */
  const TAB_KINDS = {
    announcements: 'announcement',
    syllabus: 'syllabus',
    modules: null,
    assignments: 'assignment',
    discussions: 'discussion',
    files: 'file',
    pages: 'page',
  };
  /** Students browse these only through their tab, so a hidden tab hides the ones in no module.
      Assignments, announcements and the syllabus also reach students through the calendar and Home. */
  const TAB_ONLY_KINDS = new Set(['file', 'page']);
  const DEFAULT_TABS = ['Announcements', 'Syllabus', 'Modules', 'Assignments', 'Discussions']
    .concat(['Pages', 'Files'])
    .map((label, i) => ({ id: label.toLowerCase(), label, position: i + 1 }));

  function isTabHidden(tab) {
    return tab.hidden === true || tab.visibility === 'admins' || tab.visibility === 'none';
  }

  /** The course's tabs in Canvas order: those this script reads, and the labels of the rest.
      Without a tabs list, every tab it reads, shown to students. */
  function courseTabs(tabs) {
    const ordered = [...(tabs || DEFAULT_TABS)].sort((a, b) => a.position - b.position);
    return {
      sendable: ordered
        .filter((tab) => tab.id in TAB_KINDS)
        .map((tab) => ({ id: tab.id, label: tab.label, hidden: isTabHidden(tab) })),
      other: ordered.filter((tab) => !(tab.id in TAB_KINDS)).map((tab) => tab.label),
    };
  }

  /** Rows per kind (hidden and reason as in groupByModule), the module sections, and the items
      already listed under Modules. A kind is null when Canvas didn't return its list. */
  function tabContents(data, sendable, now) {
    const foldersById = new Map((data.folders || []).map((folder) => [folder.id, folder]));
    const isItemHidden = (kind, item) => isHidden(kind, item, foldersById, now);
    const known = Array.isArray(data.modules); // ponytail: with no module info, no tab rule either
    const hiddenTabKinds = new Set(
      sendable
        .map((tab) => tab.hidden && TAB_KINDS[tab.id])
        .filter((kind) => known && TAB_ONLY_KINDS.has(kind)),
    );
    const grouped = groupByModule({
      modules: data.modules,
      files: data.files,
      pages: data.pages,
      assignments: data.assignments,
      isItemHidden,
      now,
      hiddenTabKinds,
    });
    const placed = grouped ? grouped.sections.flatMap((section) => section.rows) : [];
    const rowOf = new Map(
      [...placed, ...(grouped ? grouped.loose.rows : [])].map((row) => [row.item, row]),
    );
    const own = (kind, item) => {
      const reason = isItemHidden(kind, item) ? 'item' : hiddenTabKinds.has(kind) ? 'tab' : null;
      return { kind, item, hidden: Boolean(reason), reason };
    };
    const rows = (kind, list) =>
      list &&
      (grouped && MODULE_KINDS.has(kind)
        ? list.map((item) => rowOf.get(item)).filter(Boolean)
        : list.map((item) => own(kind, item)));
    const files = data.files && data.files.filter(isReadableFile);
    return {
      modules: data.modules && (grouped ? grouped.sections : []),
      inModules: new Set(placed.map((row) => row.item)),
      file: rows('file', files),
      page: rows('page', data.pages),
      assignment: rows('assignment', data.assignments),
      announcement: rows('announcement', data.announcements),
      discussion: rows('discussion', data.discussions),
      syllabus: data.course.syllabus_body ? [own('syllabus', data.course)] : [],
      unreadable: data.files ? data.files.length - files.length : 0,
    };
  }

  /** Step 1's line under a tab, and whether it holds anything to send. */
  function tabSummary(id, contents) {
    const none = { meta: 'Nothing GiesChat can read here.', empty: true };
    if (id === 'modules') {
      const sections = contents.modules;
      if (!sections) {
        return { meta: "Canvas didn't return this course's modules.", empty: true };
      }
      const items = sections.reduce((n, section) => n + section.rows.length, 0);
      return items
        ? {
            meta: `${plural(sections.length, 'module')} \u00b7 ${plural(items, 'item')}`,
            empty: false,
          }
        : none;
    }
    const kind = TAB_KINDS[id];
    const rows = contents[kind];
    if (!rows) {
      return {
        meta: `Canvas didn't return this course's ${KINDS[kind].title.toLowerCase()}.`,
        empty: true,
      };
    }
    if (!rows.length) {
      return none;
    }
    const loose = rows.filter((row) => !contents.inModules.has(row.item)).length;
    const parts = [
      kind === 'syllabus' ? 'One document' : plural(rows.length, KINDS[kind].noun),
      BUNDLES[kind] ? BUNDLES[kind].summary : null,
      contents.inModules.size && MODULE_KINDS.has(kind) ? `${loose} not in a module` : null,
    ];
    return { meta: parts.filter(Boolean).join(' \u00b7 '), empty: false };
  }

  function safeName(title) {
    return title
      .replace(/[\\/:*?"<>|]/g, '-')
      .trim()
      .slice(0, 120);
  }

  function escapeHtml(s) {
    return String(s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  }

  function pageHtml(title, bodyHtml) {
    const t = escapeHtml(title);
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${t}</title></head><body><h1>${t}</h1>${bodyHtml}</body></html>`;
  }

  // ponytail: a text-only PDF (headings, paragraphs, bullets, table rows; no images or styling),
  // written here so no PDF library has to load onto the Canvas page. Use a real renderer if
  // professors need the layout itself.
  /** Helvetica advance widths (1/1000 em) for ASCII 32-126, from its AFM. */
  const HELVETICA = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
    556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
    611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
    667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
    222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
  ];
  /** Punctuation outside Latin-1 that WinAnsiEncoding still has. */
  const WIN_ANSI = {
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
    ' ': 0x20,
  };
  const BLOCK_TAGS = new Set(
    'ADDRESS ARTICLE ASIDE BLOCKQUOTE CAPTION DD DIV DL DT FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION TABLE TBODY TD TFOOT TH THEAD TR UL'.split(
      ' ',
    ),
  );
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);
  const LISTS = new Set(['UL', 'OL']);

  function winAnsi(ch) {
    const code = ch.charCodeAt(0);
    if (WIN_ANSI[ch]) {
      return WIN_ANSI[ch];
    }
    return (code >= 32 && code < 127) || (code >= 0xa1 && code < 256) ? code : 0x3f;
  }

  function textWidth(text, size, bold) {
    const units = [...text].reduce((sum, ch) => {
      const code = winAnsi(ch);
      return sum + (code >= 32 && code < 127 ? HELVETICA[code - 32] : 556);
    }, 0);
    return (units * size * (bold ? 1.1 : 1)) / 1000; // ponytail: bold is about 10% wider
  }

  /** Greedy word wrap; a word wider than the line is broken. */
  function wrapText(text, size, bold, maxWidth) {
    const fits = (s) => textWidth(s, size, bold) <= maxWidth;
    const lines = [];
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
        let cut = line.length - 1;
        while (cut > 1 && !fits(line.slice(0, cut))) {
          cut -= 1;
        }
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    return line ? [...lines, line] : lines;
  }

  /** The readable blocks of an HTML fragment: headings, paragraphs, list items and table rows. */
  function htmlBlocks(html) {
    const blocks = [];
    const push = (text, extra) => {
      const clean = text.replace(/\s+/g, ' ').trim();
      if (clean) {
        blocks.push({ text: clean, size: 11, bold: false, indent: 0, ...extra });
      }
    };
    const walk = (node, indent) => {
      let inline = '';
      const flush = () => {
        push(inline, { indent });
        inline = '';
      };
      node.childNodes.forEach((child) => {
        if (child.nodeType === 3) {
          inline += child.textContent;
          return;
        }
        if (child.nodeType !== 1 || SKIP_TAGS.has(child.tagName)) {
          return;
        }
        const tag = child.tagName;
        if (tag === 'BR') {
          flush();
          return;
        }
        if (!BLOCK_TAGS.has(tag)) {
          inline += child.textContent;
          return;
        }
        flush();
        if (/^H[1-6]$/.test(tag)) {
          push(child.textContent, { size: tag === 'H1' ? 15 : 13, bold: true, indent });
        } else if (tag === 'TR') {
          const cells = [...child.children].map((cell) => cell.textContent.trim());
          push(cells.join(' | '), { indent });
        } else if (tag === 'LI') {
          const nested = [...child.children].filter((el) => LISTS.has(el.tagName));
          const own = [...child.childNodes].filter((el) => !nested.includes(el));
          const text = own.map((el) => el.textContent).join('');
          if (text.trim()) {
            push(`• ${text}`, { indent });
          }
          nested.forEach((list) => walk(list, indent + 18));
        } else {
          walk(child, LISTS.has(tag) || tag === 'BLOCKQUOTE' ? indent + 18 : indent);
        }
      });
      flush();
    };
    walk(new DOMParser().parseFromString(html, 'text/html').body, 0);
    return blocks;
  }

  function pdfString(text) {
    return [...text]
      .map((ch) => {
        const code = winAnsi(ch);
        if (code === 0x28 || code === 0x29 || code === 0x5c) {
          return `\\${String.fromCharCode(code)}`;
        }
        return code > 126 ? `\\${code.toString(8).padStart(3, '0')}` : String.fromCharCode(code);
      })
      .join('');
  }

  /** A US Letter PDF of the title and the HTML's text. All ASCII, so its length is its byte count. */
  function textPdf(title, bodyHtml) {
    const [width, height, margin] = [612, 792, 72];
    const pages = [[]];
    let y = height - margin;
    [{ text: title, size: 16, bold: true, indent: 0 }, ...htmlBlocks(bodyHtml)].forEach((block) => {
      const lead = block.size * 1.35;
      wrapText(block.text, block.size, block.bold, width - 2 * margin - block.indent).forEach(
        (line) => {
          if (y - lead < margin) {
            pages.push([]);
            y = height - margin;
          }
          y -= lead;
          const font = block.bold ? 'F2' : 'F1';
          pages[pages.length - 1].push(
            `BT /${font} ${block.size} Tf ${margin + block.indent} ${y.toFixed(1)} Td (${pdfString(line)}) Tj ET`,
          );
        },
      );
      y -= block.size * 0.5;
    });
    const font = (name) =>
      `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`;
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '',
      font('Helvetica'),
      font('Helvetica-Bold'),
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
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return out;
  }

  /** A document GiesChat writes from Canvas text: a web page, or a text PDF of the same content. */
  function documentFile(baseName, title, bodyHtml, format) {
    return format === 'pdf'
      ? new File([textPdf(title, bodyHtml)], `${baseName}.pdf`, { type: 'application/pdf' })
      : new File([pageHtml(title, bodyHtml)], `${baseName}.html`, { type: 'text/html' });
  }

  function formatDate(value, options) {
    return new Date(value).toLocaleDateString('en-US', { ...options, timeZone: TIME_ZONE });
  }

  function monthDay(value) {
    return formatDate(value, { month: 'short', day: 'numeric' });
  }

  function fullDate(value) {
    return formatDate(value, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function dueText(dueAt) {
    if (!dueAt) {
      return 'No due date';
    }
    const time = new Date(dueAt).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: TIME_ZONE,
    });
    return `Due ${fullDate(dueAt)} ${time}`;
  }

  function plural(n, noun, nouns = `${noun}s`) {
    return `${n} ${n === 1 ? noun : nouns}`;
  }

  function notShownText({ quiz, discussion, link, tool, unreadable }) {
    const parts = [
      quiz && plural(quiz, 'quiz', 'quizzes'),
      discussion && plural(discussion, 'discussion'),
      link && plural(link, 'web link'),
      tool && plural(tool, 'external tool'),
      unreadable && `${plural(unreadable, 'file')} GiesChat can't read`,
    ].filter(Boolean);
    return parts.length ? `Not shown: ${parts.join(', ')}.` : null;
  }

  function pointsText(points) {
    return points == null ? '' : plural(points, 'point');
  }

  function dated(prefix, value, format = monthDay) {
    return Number.isNaN(Date.parse(value)) ? '' : `${prefix} ${format(value)}`;
  }

  /** Kinds whose ticked items are saved together as one document. */
  const BUNDLES = {
    assignment: {
      title: 'Assignments',
      summary: 'saved as one document',
      hint: 'Saved together as one document. Due dates are copied as of today; if they change in Canvas, import again.',
      note: 'Due dates may have changed in Canvas since.',
      line: (a) =>
        [dueText(a.due_at), pointsText(a.points_possible)].filter(Boolean).join(' \u00b7 '),
      body: (a) => a.description,
    },
    announcement: {
      title: 'Announcements',
      summary: 'saved as one document',
      hint: 'Saved together as one document.',
      note: "Announcements posted later aren't included.",
      line: (a) => dated('Posted', a.posted_at, fullDate),
      body: (a) => a.message,
    },
    discussion: {
      title: 'Discussions',
      summary: 'one document, no student replies',
      hint: 'Saved together as one document. Only the prompts are sent, never student replies.',
      note: 'Discussion prompts only; student replies are not included.',
      line: (d) => dated('Posted', d.posted_at, fullDate),
      body: (d) => d.message,
    },
  };

  function bundleDocument(kind, items, courseName, now) {
    const { title, note, line, body } = BUNDLES[kind];
    const sections = items.map(
      (item) =>
        `<h2>${escapeHtml(KINDS[kind].name(item))}</h2><p>${line(item)}</p>${body(item) || ''}`,
    );
    return {
      title: `${title}: ${courseName}`,
      body: `<p>Imported ${fullDate(now)}. ${note}</p>${sections.join('')}`,
    };
  }

  function bundleHtml(kind, items, courseName, now) {
    const { title, body } = bundleDocument(kind, items, courseName, now);
    return pageHtml(title, body);
  }

  function bundleFileName(kind, courseCode, now, format = 'html') {
    return `${BUNDLES[kind].title} (${safeName(courseCode)}, imported ${monthDay(now)}).${format}`;
  }

  function syllabusFileName(courseCode, format = 'html') {
    return `Syllabus (${safeName(courseCode)}).${format}`;
  }

  async function downloadAll(items, fetchItem) {
    const files = [];
    const failed = [];
    for (const item of items) {
      try {
        files.push(await fetchItem(item));
      } catch (error) {
        failed.push({
          name: item.name,
          reason: error instanceof TypeError ? BLOCKED : error.message,
        });
      }
    }
    return { files, failed };
  }

  function openRelay(open, origin) {
    const win = open(
      `${origin}/canvas-relay.html`,
      'gieschat-canvas-relay',
      'popup,width=480,height=640',
    );
    return win ? { win } : { error: 'popup-blocked' };
  }

  const HOST_ID = 'gieschat-canvas-import';
  const RESULT_TIMEOUT_MS = 20000;
  const STYLES = `
    * { box-sizing: border-box; }
    dialog { width: min(440px, calc(100vw - 24px)); max-width: none; max-height: calc(100vh - 24px); margin: 12px 12px auto auto;
      padding: 0; border: 0; border-radius: 12px; overflow: hidden; background: #fff; color: #212121; color-scheme: light;
      box-shadow: 0 12px 40px rgba(0,0,0,.3); font: 14px/1.4 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
    dialog[open] { display: flex; flex-direction: column; }
    dialog::backdrop { background: rgba(0,0,0,.35); }
    .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; padding: 12px 16px; background: #13294b; color: #fff; }
    h2 { font-size: 15px; margin: 0; }
    .sub { margin: 2px 0 0; font-size: 12px; color: #dbe3f0; }
    .steps { display: flex; gap: 6px; margin: 10px 16px 0; padding: 0; list-style: none; font-size: 12px; color: #424242; }
    .steps li { padding: 1px 8px; border-radius: 999px; background: #eef1f5; }
    .steps [aria-current] { background: #13294b; color: #fff; }
    .intro { margin: 8px 16px 0; font-size: 13px; color: #424242; }
    .intro:focus { outline: none; }
    .tab { font-weight: 600; color: #13294b; }
    .item:has(input:disabled) { cursor: default; }
    .item:has(input:disabled) .tab { color: #595959; }
    .cant { margin-top: 12px; }
    .format { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: center; margin: 0 0 8px; font-size: 13px; color: #424242; }
    .format > span { flex-basis: 100%; }
    .format label { display: inline-flex; gap: 6px; align-items: center; cursor: pointer; color: #212121; }
    .format input { margin: 0; }
    .list { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 4px 16px 10px; }
    fieldset { min-width: 0; margin: 12px 0 0; padding: 0; border: 0; }
    legend { padding: 0 0 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .05em; color: #424242; }
    .note { margin: 0 0 6px; font-size: 12px; color: #595959; }
    .all { display: inline-flex; gap: 6px; align-items: center; margin: 0 0 4px; font-size: 12px; color: #13294b; cursor: pointer; }
    .item { display: flex; gap: 10px; align-items: flex-start; padding: 7px 4px; border-bottom: 1px solid #eef1f5; font-size: 13px; cursor: pointer; }
    input { flex: none; width: 16px; height: 16px; margin: 2px 0 0; accent-color: #13294b; }
    .meta { display: block; font-size: 12px; color: #595959; }
    .flag { margin-left: 4px; padding: 0 7px; border-radius: 999px; font-size: 11px; white-space: nowrap; color: #8a2c0d; background: #fdece4; }
    .kind { margin-left: 4px; padding: 0 6px; border-radius: 4px; font-size: 11px; color: #13294b; background: #eef3fb; }
    details { margin: 14px 0 0; border: 1px solid #dfe5ee; border-radius: 8px; }
    summary { padding: 8px 10px; font-size: 13px; font-weight: 600; color: #13294b; cursor: pointer; }
    details .inner { padding: 0 10px 8px; }
    .foot { padding: 10px 16px; border-top: 1px solid #b9c7dc; }
    .msg { margin: 0 0 8px; padding: 8px 10px; border-radius: 8px; font-size: 13px; white-space: pre-line; }
    .msg:empty { margin: 0; padding: 0; }
    .msg a { color: inherit; font-weight: 600; }
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    .busy { background: #eef3fb; color: #13294b; }
    .ok { background: #e8f4ec; color: #1d5b33; }
    .err { background: #fdece4; color: #8a2c0d; }
    .bar { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .count { font-size: 13px; color: #424242; }
    button { min-height: 32px; padding: 6px 12px; border: 1px solid #9fb2cf; border-radius: 8px; background: #fff; color: #212121; font: inherit; font-size: 13px; cursor: pointer; }
    .primary { border-color: #c84113; background: #c84113; color: #fff; }
    .primary:hover:not([aria-disabled="true"]) { border-color: #a8360f; background: #a8360f; }
    [aria-disabled="true"] { opacity: .6; cursor: not-allowed; }
    .close { flex: none; width: 32px; height: 32px; padding: 0; border: 0; background: none; color: #fff; font-size: 16px; }
    button:focus-visible, input:focus-visible, summary:focus-visible, a:focus-visible { outline: 2px solid #13294b; outline-offset: 2px; }
    .close:focus-visible, h2:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  `;

  let lastId = 0;
  const uid = () => `gc-${++lastId}`;

  function h(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, value));
    (children || []).forEach((child) => child != null && node.append(child));
    return node;
  }

  /** The last message written while the GiesChat window had focus; screen readers skip it, so it is said again on return. */
  let unheard = null;

  function newTabLink({ href, text }) {
    return h('a', { href, target: '_blank', rel: 'noopener' }, [
      text,
      h('span', { class: 'sr-only' }, [' (opens in a new tab)']),
      h('span', { 'aria-hidden': 'true' }, [' \u2197']),
    ]);
  }

  function say(node, text, tone, link) {
    unheard = document.hasFocus() ? null : [node, text, tone, link];
    node.textContent = '';
    node.className = 'msg';
    requestAnimationFrame(() => {
      node.className = `msg ${tone || ''}`;
      node.textContent = text;
      if (link) {
        node.append(' ', newTabLink(link));
      }
    });
  }

  function sayUnheard() {
    if (unheard) {
      say(...unheard);
    }
  }

  function formatSize(bytes) {
    return bytes < 1048576
      ? `${Math.max(1, Math.round(bytes / 1024))} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;
  }

  const KINDS = {
    file: {
      title: 'Files',
      noun: 'file',
      flag: 'Hidden from students',
      name: (f) => f.display_name,
      meta: (f) => `${extensionOf(f.display_name).toUpperCase()}, ${formatSize(f.size)}`,
    },
    page: {
      title: 'Pages',
      noun: 'Page',
      chip: 'Page',
      flag: 'Unpublished',
      name: (p) => p.title,
      meta: (p) => dated('Updated', p.updated_at),
    },
    assignment: {
      title: 'Assignments',
      noun: 'assignment',
      chip: 'Assignment',
      flag: 'Unpublished',
      name: (a) => a.name,
      meta: (a) =>
        [a.due_at ? `Due ${monthDay(a.due_at)}` : 'No due date', pointsText(a.points_possible)]
          .filter(Boolean)
          .join(', '),
    },
    announcement: {
      title: 'Announcements',
      noun: 'announcement',
      flag: 'Hidden from students',
      name: (a) => a.title,
      meta: (a) => dated('Posted', a.posted_at) || dated('Posts', a.delayed_post_at),
    },
    discussion: {
      title: 'Discussions',
      noun: 'discussion prompt',
      flag: 'Hidden from students',
      name: (d) => d.title,
      meta: (d) =>
        [
          dated('Posted', d.posted_at),
          d.discussion_subentry_count != null &&
            plural(d.discussion_subentry_count, 'reply', 'replies'),
        ]
          .filter(Boolean)
          .join(', '),
    },
    syllabus: {
      title: 'Syllabus',
      name: () => 'Syllabus',
      meta: () => 'The course syllabus, as one document',
    },
  };

  function mount() {
    const returnFocus = document.activeElement;
    const host = h('div', { id: HOST_ID, style: 'all: initial' });
    const heading = h('h2', { id: 'gc-title', tabindex: '-1' }, ['Send to GiesChat']);
    const sub = h('p', { id: 'gc-sub', class: 'sub' });
    const closeButton = h(
      'button',
      { type: 'button', class: 'close', 'aria-label': 'Close Send to GiesChat' },
      ['\u2715'],
    );
    const msg = h('p', { class: 'msg', role: 'status' });
    const foot = h('div', { class: 'foot' }, [msg]);
    const dialog = h('dialog', { 'aria-labelledby': 'gc-title', 'aria-describedby': 'gc-sub' }, [
      h('div', { class: 'head' }, [h('div', {}, [heading, sub]), closeButton]),
      foot,
    ]);
    const abort = new AbortController();
    const close = () => {
      if (abort.signal.aborted) {
        return;
      }
      abort.abort();
      host.remove();
      if (returnFocus && returnFocus.isConnected) {
        returnFocus.focus();
      }
    };
    closeButton.addEventListener('click', close);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('close', close);
    window.addEventListener('focus', sayUnheard, { signal: abort.signal });
    host.addEventListener('keydown', (event) => event.stopPropagation());
    host.attachShadow({ mode: 'open' }).append(h('style', {}, [STYLES]), dialog);
    document.body.append(host);
    dialog.showModal();
    heading.focus();
    return { dialog, sub, msg, foot, close, signal: abort.signal };
  }

  /** One checkbox row, ticked unless flagged. chip: a kind label; flag: why students can't see it. */
  function checkRow({ name, chip, flag, meta, nameClass }) {
    const [nameId, kindId, flagId, metaId] = [uid(), uid(), uid(), uid()];
    const input = h('input', {
      type: 'checkbox',
      'aria-labelledby': [nameId, chip && kindId, flag && flagId].filter(Boolean).join(' '),
      'aria-describedby': metaId,
    });
    input.checked = !flag;
    const label = h('label', { class: 'item' }, [
      input,
      h('span', {}, [
        h('span', { id: nameId, ...(nameClass ? { class: nameClass } : {}) }, [name]),
        chip ? h('span', { id: kindId, class: 'kind' }, [chip]) : null,
        flag ? h('span', { id: flagId, class: 'flag' }, [flag]) : null,
        h('span', { id: metaId, class: 'meta' }, [meta]),
      ]),
    ]);
    return { input, label };
  }

  /** mixed: the group holds several kinds (a module), so Pages and assignments carry a kind chip.
      Only a row's own rules give it its kind's flag ("Unpublished"). */
  function itemRow(row, mixed) {
    const { kind, item } = row;
    const flag = !row.hidden
      ? null
      : row.reason === 'item'
        ? KINDS[kind].flag
        : 'Hidden from students';
    const { input, label } = checkRow({
      name: KINDS[kind].name(item),
      chip: mixed ? KINDS[kind].chip : null,
      flag,
      meta: KINDS[kind].meta(item),
    });
    return { kind, item, input, flagged: Boolean(flag), label };
  }

  /** The note, Select all and rows of one group; the caller wraps them in a fieldset or details. */
  function selectGroup(rows, note, allText) {
    const selectable = rows.filter((row) => !row.flagged);
    const noteId = note ? uid() : null;
    const all =
      selectable.length && rows.length > 1
        ? h('input', { type: 'checkbox', ...(noteId ? { 'aria-describedby': noteId } : {}) })
        : null;
    if (all) {
      all.addEventListener('change', () =>
        selectable.forEach((row) => (row.input.checked = all.checked)),
      );
    }
    return {
      rows,
      selectable,
      all,
      note: note ? h('p', { id: noteId, class: 'note' }, [note]) : null,
      select: all ? h('label', { class: 'all' }, [all, allText]) : null,
      labels: rows.map((row) => row.label),
    };
  }

  function renderModules(sections) {
    return sections.map((section) => {
      const group = selectGroup(
        section.rows.map((row) => itemRow(row, true)),
        notShownText(section.notShown),
        `Select all in ${section.name}`,
      );
      const flags = [
        section.unpublished ? 'Unpublished module' : null,
        section.opens ? `Opens ${monthDay(section.opens)}` : null,
      ].filter(Boolean);
      const legend = h('legend', {}, [
        `${section.name} (${section.rows.length})`,
        ...flags.flatMap((flag) => [' ', h('span', { class: 'flag' }, [flag])]),
      ]);
      return {
        ...group,
        node: h('fieldset', {}, [legend, group.select, ...group.labels, group.note]),
      };
    });
  }

  async function canvasGet(url) {
    const res = await fetch(url, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Canvas answered ${res.status}`);
    }
    return { items: parseCanvasJson(await res.text()), link: res.headers.get('Link') };
  }

  /** Null when any modules call fails: the checklist then keeps the type layout. */
  async function loadModules(api) {
    try {
      const modules = await fetchAll(`${api}/modules?include[]=items&per_page=100`, canvasGet);
      return await Promise.all(
        modules.map(async (mod) =>
          mod.items
            ? mod
            : {
                ...mod,
                items: await fetchAll(`${api}/modules/${mod.id}/items?per_page=100`, canvasGet),
              },
        ),
      );
    } catch {
      return null;
    }
  }

  async function loadCourse(api) {
    const list = (what, query = '') =>
      fetchAll(`${api}/${what}?per_page=100${query}`, canvasGet).catch(() => null);
    const [course, files, pages, assignments, folders, modules, tabs, announcements, discussions] =
      await Promise.all([
        canvasGet(`${api}?include[]=syllabus_body`).then((res) => res.items),
        list('files'),
        list('pages'),
        list('assignments'),
        list('folders'),
        loadModules(api),
        fetchAll(`${api}/tabs`, canvasGet).catch(() => null),
        list('discussion_topics', '&only_announcements=true'),
        list('discussion_topics'),
      ]);
    return {
      course,
      files,
      pages,
      assignments,
      folders,
      modules,
      tabs,
      announcements,
      discussions,
    };
  }

  async function fileFromCanvas(file) {
    if (!file.url) {
      throw new Error('No download link');
    }
    const res = await fetch(file.url);
    if (!res.ok) {
      throw new Error(`Canvas answered ${res.status}`);
    }
    return new File([await res.blob()], file.display_name, {
      type: fileType(file['content-type'], file.display_name),
    });
  }

  async function pageFromCanvas(api, page, format) {
    const full = (await canvasGet(`${api}/pages/${encodeURIComponent(page.url)}`)).items;
    return documentFile(safeName(full.title), full.title, full.body || '', format);
  }

  /** format: 'html' or 'pdf', for the documents written from Canvas text. Files keep their own. */
  function buildJobs(picked, api, course, format = 'html') {
    const of = (kind) => picked.filter((row) => row.kind === kind).map((row) => row.item);
    const jobs = [
      ...of('file').map((file) => ({ name: file.display_name, load: () => fileFromCanvas(file) })),
      ...of('page').map((page) => ({
        name: page.title,
        load: () => pageFromCanvas(api, page, format),
      })),
    ];
    const written = (name, title, body) => ({
      name: `${name}.${format}`,
      load: async () => documentFile(name, title, body, format),
    });
    const now = new Date();
    const base = (fileName) => fileName.replace(/\.html$/, '');
    if (of('syllabus').length) {
      jobs.push(
        written(
          base(syllabusFileName(course.course_code)),
          `Syllabus: ${course.name}`,
          course.syllabus_body,
        ),
      );
    }
    Object.keys(BUNDLES)
      .filter((kind) => of(kind).length)
      .forEach((kind) => {
        const { title, body } = bundleDocument(kind, of(kind), course.name, now);
        jobs.push(written(base(bundleFileName(kind, course.course_code, now)), title, body));
      });
    return jobs;
  }

  function waitForMessage(win, origin, type, signal) {
    return new Promise((resolve) => {
      window.addEventListener(
        'message',
        function onMessage(event) {
          if (event.source !== win || event.origin !== origin || event.data?.type !== type) {
            return;
          }
          window.removeEventListener('message', onMessage);
          resolve(event.data);
        },
        { signal },
      );
    });
  }

  const ASKING = Symbol('asking');

  /** Resolves as if GiesChat cancelled once the professor closes its window; `stop` ends the polling. */
  function whenClosed(win, signal, everyMs = 500) {
    let timer;
    const promise = new Promise((resolve) => {
      timer = setInterval(() => {
        if (win.closed) {
          clearInterval(timer);
          resolve({ ok: false, reason: 'closed' });
        }
      }, everyMs);
    });
    const stop = () => clearInterval(timer);
    signal.addEventListener('abort', stop);
    return { promise, stop };
  }

  /**
   * Downloads, then hands the files to the GiesChat window. Its answer is due within RESULT_TIMEOUT_MS,
   * unless it says no tab was waiting and it is asking the professor which agent: then there is no
   * time limit, only their answer, Cancel, or the window being closed.
   */
  async function handOff(win, origin, course, jobs, signal, onChoosing) {
    signal.addEventListener('abort', () => win.close());
    const ready = waitForMessage(win, origin, CHANNEL_MESSAGES.relayReady, signal);
    const answer = waitForMessage(win, origin, CHANNEL_MESSAGES.result, signal);
    const asking = waitForMessage(win, origin, CHANNEL_MESSAGES.choosing, signal).then(
      () => ASKING,
    );
    const { files, failed } = await downloadAll(jobs, (job) => job.load());
    if (!files.length) {
      win.close();
      return { sent: false, result: null, failed };
    }
    const posted = ready.then(() => {
      if (signal.aborted) {
        return null;
      }
      const courseUrl = `${location.origin}/courses/${course.id}`;
      win.postMessage(
        { type: CHANNEL_MESSAGES.files, course: course.name, courseUrl, files },
        origin,
      );
      return answer;
    });
    const timeout = new Promise((resolve) => setTimeout(resolve, RESULT_TIMEOUT_MS, null));
    let result = await Promise.race([posted, timeout, asking]);
    if (result === ASKING) {
      onChoosing?.();
      const closed = whenClosed(win, signal);
      result = await Promise.race([answer, closed.promise]);
      closed.stop();
    }
    if (!result) {
      win.close();
    }
    return { sent: true, result, failed };
  }

  function failureList(failed) {
    return failed.map((f) => `${f.name} (${f.reason})`).join(', ');
  }

  function resultMessage({ sent, result, failed: downloadFailed }, origin) {
    if (!sent) {
      return [
        `Nothing was sent to GiesChat. Couldn't download: ${failureList(downloadFailed)}. Choose Send to GiesChat to try again.`,
        'err',
      ];
    }
    if (!result) {
      return ["GiesChat didn't answer. Check the GiesChat tab and try again.", 'err'];
    }
    if (!result.ok && (result.reason === 'cancelled' || result.reason === 'closed')) {
      return ['Nothing was sent. Choose Send to GiesChat to try again.', ''];
    }
    if (!result.ok) {
      return [
        "GiesChat isn't waiting for files. In GiesChat, open your agent, choose Add, then From Canvas, and choose Send to GiesChat again.",
        'err',
      ];
    }
    const failed = downloadFailed.concat(result.failed);
    const agent = result.agentName || 'your GiesChat agent';
    const picked = result.via === 'picker';
    /** Sent only by a relay that replaces same-name documents; older relays leave them out. */
    const replaced = result.replaced || [];
    const notReplaced = result.notReplaced || [];
    const lines = [
      result.added.length
        ? `Sent ${plural(result.added.length, 'item')} to ${agent}.${picked ? '' : ' Switch back to your GiesChat tab to see them.'}`
        : `Nothing new was added to ${agent}.`,
      replaced.length ? `Replaced the older copy of: ${replaced.join(', ')}` : null,
      notReplaced.length
        ? `Couldn't remove the older copy of: ${notReplaced.join(', ')}. It now appears twice in GiesChat; remove the first one.`
        : null,
      result.skipped.length ? `Skipped (listed twice): ${result.skipped.join(', ')}` : null,
      failed.length ? `Couldn't add: ${failureList(failed)}` : null,
    ];
    const link =
      picked && result.agentId && origin
        ? {
            href: `${origin}/admin?agent=${encodeURIComponent(result.agentId)}`,
            text: 'Open it in GiesChat',
          }
        : null;
    const message = [
      lines.filter(Boolean).join('\n'),
      failed.length || notReplaced.length ? 'err' : 'ok',
    ];
    return link ? [...message, link] : message;
  }

  const rowKey = (row) => `${row.kind}:${row.item.id ?? row.item.url}`;

  /** Swap the dialog's body for one step's nodes and footer bar, then move focus to the step. */
  function showStep(ui, nodes, bar, focus) {
    (ui.stepNodes || []).forEach((node) => node.remove());
    ui.stepNodes = [...nodes, bar];
    ui.foot.before(...nodes);
    ui.foot.append(bar);
    say(ui.msg, '');
    focus.focus();
  }

  function stepsNav(current) {
    return h(
      'ol',
      { class: 'steps', 'aria-label': 'Steps' },
      ['Tabs', 'Items'].map((name, i) =>
        h('li', i === current ? { 'aria-current': 'step' } : {}, [`${i + 1} · ${name}`]),
      ),
    );
  }

  function renderChecklist(ui, origin, api, data) {
    const { sendable, other } = courseTabs(data.tabs);
    const contents = tabContents(data, sendable, new Date());
    const tabs = sendable.map((tab) => ({ ...tab, ...tabSummary(tab.id, contents) }));
    ui.sub.textContent = data.course.name;
    ui.dialog.setAttribute('aria-describedby', 'gc-sub gc-intro');
    renderTabsStep({
      ui,
      origin,
      api,
      data,
      contents,
      tabs,
      other,
      picked: new Set(tabs.filter((tab) => !tab.hidden && !tab.empty).map((tab) => tab.id)),
      checked: new Map(),
      format: 'html',
    });
  }

  /** Step 1: which tabs to look at. Tabs students can't see start unticked. */
  function renderTabsStep(ctx) {
    const { ui } = ctx;
    const rows = ctx.tabs.map((tab) => {
      const row = checkRow({
        name: tab.label,
        flag: tab.hidden ? 'Hidden from students' : null,
        meta: tab.meta,
        nameClass: 'tab',
      });
      row.input.checked = ctx.picked.has(tab.id);
      row.input.disabled = tab.empty;
      return { tab, ...row };
    });
    const intro = h('p', { id: 'gc-intro', class: 'intro', tabindex: '-1' }, [
      "Which parts of your course should GiesChat look at? Tabs students can't see start unticked.",
    ]);
    const list = h('div', { class: 'list' }, [
      h('fieldset', {}, [
        h('legend', {}, [`Tabs GiesChat can read (${rows.length})`]),
        ...rows.map((row) => row.label),
      ]),
      ctx.other.length
        ? h('p', { class: 'note cant' }, [`Can't be sent: ${ctx.other.join(', ')}.`])
        : null,
    ]);
    const count = h('span', { id: 'gc-count', class: 'count', role: 'status' });
    const cancel = h('button', { type: 'button' }, ['Cancel']);
    const next = h('button', { type: 'button', class: 'primary', 'aria-describedby': 'gc-count' }, [
      'Next: choose items',
    ]);
    const picked = () => rows.filter((row) => row.input.checked);
    const refresh = () => (count.textContent = `${plural(picked().length, 'tab')} selected`);
    list.addEventListener('change', refresh);
    cancel.addEventListener('click', ui.close);
    next.addEventListener('click', () => {
      if (!picked().length) {
        say(ui.msg, 'Choose at least one tab.', 'err');
        return;
      }
      ctx.picked = new Set(picked().map((row) => row.tab.id));
      renderItemsStep(ctx);
    });
    const bar = h('div', { class: 'bar' }, [count, h('span', {}, [cancel, ' ', next])]);
    showStep(ui, [stepsNav(0), intro, list], bar, intro);
    refresh();
  }

  /** One picked tab in step 2. With Modules picked, items already listed there aren't repeated. */
  function tabSection(tab, ctx) {
    const { contents } = ctx;
    const wrap = (groups) => ({
      groups,
      node: h('details', { open: '' }, [
        h('summary', {}, [
          tab.label,
          ...(tab.hidden ? [' ', h('span', { class: 'flag' }, ['Hidden from students'])] : []),
        ]),
        h(
          'div',
          { class: 'inner' },
          groups.map((group) => group.node),
        ),
      ]),
    });
    if (tab.id === 'modules') {
      return wrap(renderModules(contents.modules));
    }
    const kind = TAB_KINDS[tab.id];
    const all = contents[kind];
    const rows = ctx.picked.has('modules')
      ? all.filter((row) => !contents.inModules.has(row.item))
      : all;
    const listed = all.length - rows.length;
    const note = [
      listed && rows.length ? `Also under Modules: ${plural(listed, KINDS[kind].noun)}.` : null,
      listed && !rows.length ? 'Everything here is listed under Modules.' : null,
      kind === 'file' && contents.unreadable
        ? `Not shown: ${plural(contents.unreadable, 'file')} GiesChat can't read (videos, images, archives, older .ppt slides).`
        : null,
      rows.some((row) => row.reason === 'tab')
        ? `Students can't open the ones outside modules while your ${tab.label} tab is hidden.`
        : null,
      rows.length && BUNDLES[kind] ? BUNDLES[kind].hint : null,
    ]
      .filter(Boolean)
      .join(' ');
    const group = selectGroup(
      rows.map((row) => itemRow(row, false)),
      note,
      `Select all in ${tab.label}`,
    );
    if (kind === 'file' && ctx.data.modules === null) {
      group.rows.forEach((row) => (row.input.checked = false)); // no module rules to trust
    }
    return wrap([{ ...group, node: h('div', {}, [group.note, group.select, ...group.labels]) }]);
  }

  /** Step 2: items in the picked tabs, then Send. Back keeps what was ticked. */
  function renderItemsStep(ctx) {
    const { ui, data } = ctx;
    const picked = ctx.tabs.filter((tab) => ctx.picked.has(tab.id));
    const sections = picked.map((tab) => tabSection(tab, ctx));
    const groups = sections.flatMap((section) => section.groups);
    const rows = groups.flatMap((group) => group.rows);
    rows.forEach((row) => {
      const saved = ctx.checked.get(rowKey(row));
      if (saved !== undefined) {
        row.input.checked = saved;
      }
    });
    const filesPicked = ctx.picked.has('files') || ctx.picked.has('modules');
    // Course-wide notes: once, above the first section, and in no Select all's description.
    const courseNote = [
      filesPicked && data.files && !data.folders
        ? "Couldn't check Canvas folder settings, so double-check files before sending."
        : null,
      ctx.picked.has('files') && data.modules === null
        ? "Couldn't check Canvas modules, so double-check files before sending."
        : null,
    ]
      .filter(Boolean)
      .join(' ');
    const intro = h('p', { id: 'gc-intro', class: 'intro', tabindex: '-1' }, [
      `Choose what to send from ${picked.map((tab) => tab.label).join(', ')}. Items students can't see start unticked, and Select all leaves them out.`,
    ]);
    const list = h('div', { class: 'list' }, [
      courseNote ? h('p', { class: 'note' }, [courseNote]) : null,
      ...sections.map((section) => section.node),
    ]);
    const count = h('span', { id: 'gc-count', class: 'count', role: 'status' });
    const back = h('button', { type: 'button' }, ['Back']);
    const writes = rows.some((row) => row.kind !== 'file');
    const formatId = uid();
    const formats = [
      ['html', 'Web page (HTML)'],
      ['pdf', 'PDF'],
    ].map(([value, text]) => {
      const radio = h('input', { type: 'radio', name: 'gc-format', value });
      radio.checked = value === ctx.format;
      radio.addEventListener('change', () => (ctx.format = value));
      return h('label', {}, [radio, text]);
    });
    const format = writes
      ? h('div', { class: 'format', role: 'radiogroup', 'aria-labelledby': formatId }, [
          h('span', { id: formatId }, ['Save Pages and other documents as']),
          ...formats,
        ])
      : null;
    const send = h('button', { type: 'button', class: 'primary', 'aria-describedby': 'gc-count' }, [
      'Send to GiesChat',
    ]);
    let busy = false;

    const refresh = () => {
      count.textContent = `${rows.filter((row) => row.input.checked).length} selected`;
      groups.forEach(({ all, selectable }) => {
        if (!all) {
          return;
        }
        const on = selectable.filter((row) => row.input.checked).length;
        all.checked = on === selectable.length;
        all.indeterminate = on > 0 && on < selectable.length;
      });
    };

    const setBusy = (on) => {
      busy = on;
      formats.forEach((label) => (label.firstChild.disabled = on));
      [send, back].forEach((button) =>
        on ? button.setAttribute('aria-disabled', 'true') : button.removeAttribute('aria-disabled'),
      );
    };

    const sendPicked = async () => {
      if (busy) {
        return;
      }
      const chosen = rows.filter((row) => row.input.checked);
      if (!chosen.length) {
        say(ui.msg, 'Select at least one item to send.', 'err');
        return;
      }
      const relay = openRelay(window.open.bind(window), ctx.origin);
      if (relay.error) {
        say(
          ui.msg,
          'Your browser blocked the GiesChat window. Allow pop-ups for canvas.illinois.edu and choose Send again.',
          'err',
        );
        return;
      }
      setBusy(true);
      say(ui.msg, `Downloading ${plural(chosen.length, 'item')} from Canvas…`, 'busy');
      try {
        const jobs = buildJobs(chosen, ctx.api, data.course, writes ? ctx.format : 'html');
        const handed = await handOff(relay.win, ctx.origin, data.course, jobs, ui.signal, () =>
          say(
            ui.msg,
            "No GiesChat tab was waiting, so GiesChat opened a small window. Choose an agent there. If you can't see it, press Alt+Tab (Windows) or Command+` (Mac).",
            'busy',
          ),
        );
        say(ui.msg, ...resultMessage(handed, ctx.origin));
      } finally {
        setBusy(false);
      }
    };

    list.addEventListener('click', (event) => {
      if (busy && event.target.matches('input')) {
        event.preventDefault();
      }
    });
    list.addEventListener('change', refresh);
    back.addEventListener('click', () => {
      if (busy) {
        return;
      }
      rows.forEach((row) => ctx.checked.set(rowKey(row), row.input.checked));
      renderTabsStep(ctx);
    });
    send.addEventListener('click', sendPicked);
    const bar = h('div', {}, [
      format,
      h('div', { class: 'bar' }, [count, h('span', {}, [back, ' ', send])]),
    ]);
    showStep(ui, [stepsNav(1), intro, list], bar, intro);
    refresh();
  }

  function run(origin) {
    const existing = document.getElementById(HOST_ID);
    if (existing) {
      existing.shadowRoot.querySelector('h2').focus();
      return;
    }
    const ui = mount();
    const courseId = courseIdFrom(location.pathname);
    if (!courseId) {
      say(
        ui.msg,
        'Open one of your courses in Canvas first, then choose Send to GiesChat again.',
        'err',
      );
      return;
    }
    const api = `/api/v1/courses/${courseId}`;
    say(ui.msg, 'Reading this course from Canvas\u2026', 'busy');
    loadCourse(api).then(
      (data) => renderChecklist(ui, origin, api, data),
      () =>
        say(
          ui.msg,
          "Couldn't read this course from Canvas. Reload the page and choose Send to GiesChat again.",
          'err',
        ),
    );
  }

  // Where the files go. Read through Document.prototype: a named element on the Canvas page, such as
  // <embed name="currentScript" src="https://evil.example"> in a student's discussion reply, shadows
  // document.currentScript and would otherwise send the professor's files to that site.
  function gieschatOrigin(doc) {
    const script = Object.getOwnPropertyDescriptor(Document.prototype, 'currentScript').get.call(
      doc,
    );
    return new URL(script.src).origin;
  }

  if (typeof module === 'object' && module.exports) {
    // ponytail: CommonJS guard so Jest can test the helpers; a page defining a global module would break it
    module.exports = {
      CHANNEL_MESSAGES,
      parseCanvasJson,
      nextLink,
      fetchAll,
      courseIdFrom,
      isReadableFile,
      isHidden,
      fileType,
      groupByModule,
      courseTabs,
      tabContents,
      tabSummary,
      notShownText,
      KINDS,
      safeName,
      escapeHtml,
      pageHtml,
      bundleHtml,
      bundleFileName,
      htmlBlocks,
      textPdf,
      buildJobs,
      downloadAll,
      openRelay,
      loadCourse,
      handOff,
      resultMessage,
      gieschatOrigin,
    };
  } else {
    run(gieschatOrigin(document));
  }
})();
