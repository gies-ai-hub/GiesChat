/* Send to GiesChat: loaded onto a Canvas course page by the bookmark. Reads the course with the
   professor's own Canvas login (GET only), lets them pick items, and hands the files to GiesChat. */
(function () {
  'use strict';

  const CHANNEL_MESSAGES = {
    relayReady: 'gieschat-canvas-relay-ready',
    files: 'gieschat-canvas-files',
    result: 'gieschat-canvas-result',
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
      return item.published === false;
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
  const NOT_SHOWN = {
    Quiz: 'quiz',
    Discussion: 'discussion',
    ExternalUrl: 'link',
    ExternalTool: 'tool',
  };

  /** Rows per module (each item once, module rules on top of isItemHidden), plus readable items
      in no module. Null when the course has no modules, so the caller keeps the type layout.
      A hidden row's reason: 'item' (its own rules), 'module', or 'files-tab' (a file in no module
      while the Files tab is hidden). */
  function groupByModule({
    modules,
    files,
    pages,
    assignments,
    isItemHidden,
    now,
    filesTabHidden = false,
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
        const reason = isItemHidden(kind, item)
          ? 'item'
          : kind === 'file' && filesTabHidden
            ? 'files-tab'
            : null;
        return { kind, item, hidden: Boolean(reason), reason };
      });
    return { sections, loose: { rows } };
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

  function assignmentsHtml(assignments, courseName, now) {
    const intro = `<p>Imported ${fullDate(now)}. Due dates may have changed in Canvas since.</p>`;
    const sections = assignments.map((a) => {
      const line = [dueText(a.due_at), pointsText(a.points_possible)]
        .filter(Boolean)
        .join(' \u00b7 ');
      return `<h2>${escapeHtml(a.name)}</h2><p>${line}</p>${a.description || ''}`;
    });
    return pageHtml(`Assignments: ${courseName}`, intro + sections.join(''));
  }

  function assignmentsFileName(courseCode, now) {
    return `Assignments (${safeName(courseCode)}, imported ${monthDay(now)}).html`;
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
      'popup,width=420,height=220',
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
    .intro { margin: 10px 16px 0; font-size: 13px; color: #424242; }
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
    button:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid #13294b; outline-offset: 2px; }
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

  function say(node, text, tone) {
    node.textContent = '';
    node.className = 'msg';
    requestAnimationFrame(() => {
      node.className = `msg ${tone || ''}`;
      node.textContent = text;
    });
  }

  function formatSize(bytes) {
    return bytes < 1048576
      ? `${Math.max(1, Math.round(bytes / 1024))} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;
  }

  const KINDS = {
    file: {
      title: 'Files',
      flag: 'Hidden from students',
      name: (f) => f.display_name,
      meta: (f) => `${extensionOf(f.display_name).toUpperCase()}, ${formatSize(f.size)}`,
    },
    page: {
      title: 'Pages',
      chip: 'Page',
      flag: 'Unpublished',
      name: (p) => p.title,
      meta: (p) =>
        Number.isNaN(Date.parse(p.updated_at)) ? '' : `Updated ${monthDay(p.updated_at)}`,
    },
    assignment: {
      title: 'Assignments',
      chip: 'Assignment',
      flag: 'Unpublished',
      name: (a) => a.name,
      meta: (a) =>
        [a.due_at ? `Due ${monthDay(a.due_at)}` : 'No due date', pointsText(a.points_possible)]
          .filter(Boolean)
          .join(', '),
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
    host.addEventListener('keydown', (event) => event.stopPropagation());
    host.attachShadow({ mode: 'open' }).append(h('style', {}, [STYLES]), dialog);
    document.body.append(host);
    dialog.showModal();
    heading.focus();
    return { dialog, sub, msg, foot, close, signal: abort.signal };
  }

  /** flag: the flag text, or null for a row students can see. mixed: the group holds several
      kinds, so Pages and assignments carry a kind chip. */
  function renderRow(kind, item, flag, mixed) {
    const flagged = Boolean(flag);
    const [nameId, kindId, flagId, metaId] = [uid(), uid(), uid(), uid()];
    const chip = mixed ? KINDS[kind].chip : null;
    const input = h('input', {
      type: 'checkbox',
      'aria-labelledby': [nameId, chip && kindId, flagged && flagId].filter(Boolean).join(' '),
      'aria-describedby': metaId,
    });
    input.checked = !flagged;
    const label = h('label', { class: 'item' }, [
      input,
      h('span', {}, [
        h('span', { id: nameId }, [KINDS[kind].name(item)]),
        chip ? h('span', { id: kindId, class: 'kind' }, [chip]) : null,
        flagged ? h('span', { id: flagId, class: 'flag' }, [flag]) : null,
        h('span', { id: metaId, class: 'meta' }, [KINDS[kind].meta(item)]),
      ]),
    ]);
    return { kind, item, input, flagged, label };
  }

  /** The note, Select all and rows of one group; the caller wraps them in a fieldset or details. */
  function selectGroup(rows, note, allText) {
    const selectable = rows.filter((row) => !row.flagged);
    const noteId = note ? uid() : null;
    const all = selectable.length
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

  function renderGroup(kind, items, note, hidden) {
    const group = selectGroup(
      items.map((item) => renderRow(kind, item, hidden(kind, item) ? KINDS[kind].flag : null)),
      note,
      `Select all ${KINDS[kind].title.toLowerCase()}`,
    );
    const node = h('fieldset', {}, [
      h('legend', {}, [`${KINDS[kind].title} (${items.length})`]),
      group.note,
      group.select,
      ...group.labels,
    ]);
    return { ...group, node };
  }

  /** Only a row's own rules give Pages and assignments their "Unpublished" flag. */
  function moduleRow(row) {
    const flag = row.reason === 'item' ? KINDS[row.kind].flag : 'Hidden from students';
    return renderRow(row.kind, row.item, row.hidden ? flag : null, true);
  }

  function renderModules({ sections, loose }) {
    const groups = sections.map((section) => {
      const group = selectGroup(
        section.rows.map(moduleRow),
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
    if (!loose.rows.length) {
      return groups;
    }
    const count = (kind) => loose.rows.filter((row) => row.kind === kind).length;
    const summary = [
      ['file', 'file'],
      ['page', 'Page'],
      ['assignment', 'assignment'],
    ]
      .filter(([kind]) => count(kind))
      .map(([kind, noun]) => plural(count(kind), noun))
      .join(', ');
    const group = selectGroup(
      loose.rows.map(moduleRow),
      'Usually copies from earlier semesters.',
      'Select all not in a module',
    );
    group.rows.forEach((row) => (row.input.checked = false));
    const node = h('details', {}, [
      h('summary', {}, [`Not in any module: ${summary}`]),
      h('div', { class: 'inner' }, [group.note, group.select, ...group.labels]),
    ]);
    return [...groups, { ...group, node }];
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
    const list = (what) => fetchAll(`${api}/${what}?per_page=100`, canvasGet).catch(() => null);
    const [course, files, pages, assignments, folders, modules, tabs] = await Promise.all([
      canvasGet(api).then((res) => res.items),
      list('files'),
      list('pages'),
      list('assignments'),
      list('folders'),
      loadModules(api),
      fetchAll(`${api}/tabs`, canvasGet).catch(() => null),
    ]);
    return { course, files, pages, assignments, folders, modules, tabs };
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

  async function pageFromCanvas(api, page) {
    const full = (await canvasGet(`${api}/pages/${encodeURIComponent(page.url)}`)).items;
    return new File([pageHtml(full.title, full.body || '')], `${safeName(full.title)}.html`, {
      type: 'text/html',
    });
  }

  function buildJobs(picked, api, course) {
    const of = (kind) => picked.filter((row) => row.kind === kind).map((row) => row.item);
    const jobs = [
      ...of('file').map((file) => ({ name: file.display_name, load: () => fileFromCanvas(file) })),
      ...of('page').map((page) => ({ name: page.title, load: () => pageFromCanvas(api, page) })),
    ];
    const assignments = of('assignment');
    if (assignments.length) {
      const now = new Date();
      const name = assignmentsFileName(course.course_code, now);
      const html = assignmentsHtml(assignments, course.name, now);
      jobs.push({ name, load: async () => new File([html], name, { type: 'text/html' }) });
    }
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

  async function handOff(win, origin, course, jobs, signal) {
    signal.addEventListener('abort', () => win.close());
    const ready = waitForMessage(win, origin, CHANNEL_MESSAGES.relayReady, signal);
    const answer = waitForMessage(win, origin, CHANNEL_MESSAGES.result, signal);
    const { files, failed } = await downloadAll(jobs, (job) => job.load());
    if (!files.length) {
      win.close();
      return { sent: false, result: null, failed };
    }
    const posted = ready.then(() => {
      if (signal.aborted) {
        return null;
      }
      win.postMessage({ type: CHANNEL_MESSAGES.files, course: course.name, files }, origin);
      return answer;
    });
    const timeout = new Promise((resolve) => setTimeout(resolve, RESULT_TIMEOUT_MS, null));
    const result = await Promise.race([posted, timeout]);
    if (!result) {
      win.close();
    }
    return { sent: true, result, failed };
  }

  function failureList(failed) {
    return failed.map((f) => `${f.name} (${f.reason})`).join(', ');
  }

  function resultMessage({ sent, result, failed: downloadFailed }) {
    if (!sent) {
      return [
        `Nothing was sent to GiesChat. Couldn't download: ${failureList(downloadFailed)}. Choose Send to GiesChat to try again.`,
        'err',
      ];
    }
    if (!result) {
      return ["GiesChat didn't answer. Check the GiesChat tab and try again.", 'err'];
    }
    if (!result.ok) {
      return [
        "GiesChat isn't waiting for files. In GiesChat, open your agent, choose Add, then From Canvas, and choose Send to GiesChat again.",
        'err',
      ];
    }
    const failed = downloadFailed.concat(result.failed);
    const agent = result.agentName || 'your GiesChat agent';
    const lines = [
      result.added.length
        ? `Sent ${plural(result.added.length, 'item')} to ${agent}. Switch back to your GiesChat tab to see them.`
        : `Nothing new was added to ${agent}.`,
      result.skipped.length ? `Skipped (already there): ${result.skipped.join(', ')}` : null,
      failed.length ? `Couldn't add: ${failureList(failed)}` : null,
    ];
    return [lines.filter(Boolean).join('\n'), failed.length ? 'err' : 'ok'];
  }

  function renderChecklist(
    ui,
    origin,
    api,
    { course, files, pages, assignments, folders, modules, tabs },
  ) {
    const foldersById = new Map((folders || []).map((folder) => [folder.id, folder]));
    const now = new Date();
    const hidden = (kind, item) => isHidden(kind, item, foldersById, now);
    const missing = (what) => `Canvas didn't return the course's ${what}.`;
    const filesTabHidden = (tabs || []).some((tab) => tab.id === 'files' && tab.hidden);
    const grouped = groupByModule({
      modules,
      files,
      pages,
      assignments,
      isItemHidden: hidden,
      now,
      filesTabHidden,
    });
    const readable = (files || []).filter(isReadableFile);
    const unreadable = files ? files.length - readable.length : 0;
    const fileNote = unreadable
      ? `Not shown: ${plural(unreadable, 'file')} GiesChat can't read (videos, images, archives, older .ppt slides).`
      : null;
    // Course-wide notes: once, above the first section, and in no Select all's description.
    const courseNote = [
      ...(grouped
        ? [
            files ? null : missing('files'),
            pages ? null : missing('pages'),
            assignments ? null : missing('assignments'),
          ]
        : []),
      files && !folders
        ? "Couldn't check Canvas folder settings, so double-check files before sending."
        : null,
      files && modules === null
        ? "Couldn't check Canvas modules, so double-check files before sending."
        : null,
      grouped && filesTabHidden && grouped.loose.rows.some((row) => row.kind === 'file')
        ? "Students can't open files outside modules while your Files tab is hidden."
        : null,
    ]
      .filter(Boolean)
      .join(' ');
    const groups = grouped
      ? renderModules(grouped)
      : [
          renderGroup('file', readable, files ? fileNote : missing('files'), hidden),
          renderGroup('page', pages || [], pages ? null : missing('pages'), hidden),
          renderGroup(
            'assignment',
            assignments || [],
            assignments
              ? 'Saved together as one document. Due dates are copied as of today; if they change in Canvas, import again.'
              : missing('assignments'),
            hidden,
          ),
        ];
    if (modules === null) {
      groups[0].rows.forEach((row) => (row.input.checked = false)); // files: no module rules to trust
    }
    const rows = groups.flatMap((group) => group.rows);
    const list = h('div', { class: 'list' }, [
      courseNote ? h('p', { class: 'note' }, [courseNote]) : null,
      ...groups.map((group) => group.node),
    ]);
    const count = h('span', { id: 'gc-count', class: 'count', role: 'status' });
    const cancel = h('button', { type: 'button' }, ['Cancel']);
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
      if (on) {
        send.setAttribute('aria-disabled', 'true');
      } else {
        send.removeAttribute('aria-disabled');
      }
    };

    const sendPicked = async () => {
      if (busy) {
        return;
      }
      const picked = rows.filter((row) => row.input.checked);
      if (!picked.length) {
        say(ui.msg, 'Select at least one item to send.', 'err');
        return;
      }
      const relay = openRelay(window.open.bind(window), origin);
      if (relay.error) {
        say(
          ui.msg,
          'Your browser blocked the GiesChat window. Allow pop-ups for canvas.illinois.edu and choose Send again.',
          'err',
        );
        return;
      }
      setBusy(true);
      say(ui.msg, `Downloading ${plural(picked.length, 'item')} from Canvas\u2026`, 'busy');
      try {
        const jobs = buildJobs(picked, api, course);
        say(ui.msg, ...resultMessage(await handOff(relay.win, origin, course, jobs, ui.signal)));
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
    cancel.addEventListener('click', ui.close);
    send.addEventListener('click', sendPicked);

    ui.sub.textContent = course.name;
    ui.dialog.setAttribute('aria-describedby', 'gc-sub gc-intro');
    ui.foot.before(
      h('p', { id: 'gc-intro', class: 'intro' }, [
        "Choose what to send to the GiesChat agent you're editing. Items students can't see start unticked, and Select all leaves them out.",
      ]),
      list,
    );
    ui.foot.append(h('div', { class: 'bar' }, [count, h('span', {}, [cancel, ' ', send])]));
    say(ui.msg, '');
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
      notShownText,
      KINDS,
      safeName,
      escapeHtml,
      pageHtml,
      assignmentsHtml,
      assignmentsFileName,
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
