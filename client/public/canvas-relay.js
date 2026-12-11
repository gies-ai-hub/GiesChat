/* Relay window opened by the Canvas bookmark script. Hands the files to a waiting GiesChat tab over a
   BroadcastChannel. When no tab answers, it asks which agent and adds them itself with the
   professor's GiesChat session. Either way it reports the result back to Canvas. */
(function () {
  'use strict';

  const CANVAS_ORIGINS = ['https://canvas.illinois.edu'];
  const FAKE_CANVAS = 'http://localhost:3092'; // scripts/fake-canvas.js, trusted only on a localhost relay
  const CHANNEL = 'gieschat-canvas-import';
  const ACK_TIMEOUT_MS = 3000;
  const PROGRESS_EVERY_MS = 5000;
  // ponytail: mirrors DASHBOARD_DOCUMENT_LIMIT in client/src/components/Admin/Dashboard.tsx; this page can't import it
  const DOCUMENT_LIMIT = 100;
  /** Read by CanvasImport.tsx (`readCanvasMemory`) to skip the bookmark setup and open the last course. */
  const MEMORY_KEY = 'gieschat:canvas-import';
  const LIMIT_REASON = `this agent's document limit is reached (${DOCUMENT_LIMIT} documents). Remove one in GiesChat, then send it again`;
  const MESSAGES = {
    relayReady: 'gieschat-canvas-relay-ready',
    files: 'gieschat-canvas-files',
    result: 'gieschat-canvas-result',
    choosing: 'gieschat-canvas-choosing',
  };

  function isCanvasOrigin(origin, relayHost) {
    return CANVAS_ORIGINS.includes(origin) || (relayHost === 'localhost' && origin === FAKE_CANVAS);
  }

  /** The course home on a trusted Canvas, or null. It is the only address the builder links to. */
  function courseUrl(value, relayHost) {
    try {
      const url = new URL(value);
      return isCanvasOrigin(url.origin, relayHost) && /^\/courses\/\d+\/?$/.test(url.pathname)
        ? `${url.origin}${url.pathname.replace(/\/$/, '')}`
        : null;
    } catch {
      return null;
    }
  }

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /** Dashboard agents the caller edits directly; a collaborator's changes go through a draft instead. */
  function editableAgents(rows) {
    return rows.filter((row) => row.isAuthor || row.isCoAdmin || !row.isCollaborator);
  }

  /**
   * Splits the files the way File Context does. A name already on the agent replaces that document
   * (`older` lists the copies to detach once the new one is saved) and takes no room under the limit.
   * A name sent twice is skipped, and new names fill the room left.
   */
  function planUpload(files, existing) {
    const byName = existing.reduce(
      (map, file) => map.set(file.filename, [...(map.get(file.filename) || []), file]),
      new Map(),
    );
    const room = DOCUMENT_LIMIT - existing.filter((file) => !file.metadata?.sourceUrl).length;
    const seen = new Set();
    return files.reduce(
      (plan, file) => {
        const older = byName.get(file.name) || [];
        if (seen.has(file.name)) {
          plan.skipped.push(file.name);
        } else if (older.length === 0 && plan.accepted.length - plan.older.size >= room) {
          plan.failed.push({ name: file.name, reason: LIMIT_REASON });
        } else {
          plan.accepted.push(file);
          if (older.length > 0) {
            plan.older.set(file.name, older);
          }
        }
        seen.add(file.name);
        return plan;
      },
      { accepted: [], older: new Map(), skipped: [], failed: [] },
    );
  }

  async function failure(res) {
    const body = await res.json().catch(() => null);
    return new Error(body?.message || `GiesChat answered ${res.status}`);
  }

  /** The few GiesChat calls the picker needs, signed in with the refresh cookie this origin already holds. */
  function gieschatApi(fetchImpl) {
    let token = null;
    const call = async (path, init = {}) => {
      const res = await fetchImpl(path, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw await failure(res);
      }
      return res.json();
    };
    return {
      async signIn() {
        const res = await fetchImpl('/api/auth/refresh', {
          method: 'POST',
          credentials: 'include',
        });
        const body = res.ok ? await res.json().catch(() => null) : null;
        token = body?.token ?? null;
        return token != null;
      },
      listAgents: () => call('/api/admin/usage/agents').then((body) => body.agents || []),
      agentFiles: (agentId) => call(`/api/files/agent/${encodeURIComponent(agentId)}`),
      upload(agentId, file) {
        const form = new FormData();
        form.append('endpoint', 'agents');
        form.append('endpointType', '');
        form.append('file', file, encodeURIComponent(file.name));
        form.append('file_id', crypto.randomUUID());
        form.append('agent_id', agentId);
        form.append('tool_resource', 'context');
        return call('/api/files', { method: 'POST', body: form });
      },
      /** Detaches documents from the agent; the files themselves stay, as with Remove in File Context. */
      async detach(agentId, files) {
        const res = await fetchImpl('/api/files', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            agent_id: agentId,
            tool_resource: 'context',
            files: files.map(({ file_id, filepath, source, embedded }) => ({
              file_id,
              filepath,
              source: source || 'local',
              embedded: Boolean(embedded),
            })),
          }),
        });
        if (!res.ok) {
          throw await failure(res);
        }
      },
    };
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([key, value]) => node.setAttribute(key, value));
    (children || []).forEach((child) => child != null && node.append(child));
    return node;
  }

  function relay(deps = {}) {
    const fetchImpl = deps.fetch || ((...args) => window.fetch(...args));
    const storage = deps.storage || window.localStorage;
    const byId = (id) => document.getElementById(id);
    const msg = byId('msg');
    const opener = window.opener;
    const host = location.hostname;
    const sections = [...document.querySelectorAll('[data-state]')];
    let state = 'waiting';

    const say = (text) => {
      msg.textContent = '';
      requestAnimationFrame(() => (msg.textContent = text));
    };
    /** One state at a time; focus goes to its heading so screen readers hear where they are. */
    const show = (name, title) => {
      if (name === state) {
        return;
      }
      state = name;
      msg.textContent = '';
      sections.forEach((section) => (section.hidden = section.dataset.state !== name));
      document.title = `${title} – GiesChat`;
      document.querySelector(`[data-state="${name}"] h1`).focus();
    };
    document
      .querySelectorAll('[data-close]')
      .forEach((button) => button.addEventListener('click', () => window.close()));

    if (!opener) {
      show('nothing', 'Nothing to send');
      return;
    }
    say('Waiting for files from Canvas…');

    const onFiles = (event) => {
      const data = event.data || {};
      if (
        !isCanvasOrigin(event.origin, host) ||
        event.source !== opener ||
        data.type !== MESSAGES.files
      ) {
        return;
      }
      window.removeEventListener('message', onFiles);
      const canvasOrigin = event.origin;
      const { course, files } = data;
      const course_url = courseUrl(data.courseUrl, host);
      const report = (reply) =>
        opener.postMessage({ ...reply, type: MESSAGES.result }, canvasOrigin);
      const recall = () => {
        try {
          return JSON.parse(storage.getItem(MEMORY_KEY)) || {};
        } catch {
          return {};
        }
      };
      const remember = (agentId) => {
        if (!course_url) {
          return;
        }
        const previous = recall();
        try {
          storage.setItem(
            MEMORY_KEY,
            JSON.stringify({
              ...previous,
              courseUrl: course_url,
              course,
              agentId: agentId ?? previous.agentId,
            }),
          );
        } catch {
          // ponytail: storage can be blocked (private browsing); the panel then keeps showing the setup step
        }
      };

      document.title = `Sending ${plural(files.length, 'item')} to GiesChat`;
      say(`${document.title}…`);
      const id = crypto.randomUUID();
      const channel = new BroadcastChannel(CHANNEL);
      const timer = setTimeout(() => {
        channel.close();
        void choose();
      }, ACK_TIMEOUT_MS);
      channel.onmessage = (e) => {
        if (!e.data || e.data.type !== 'result' || e.data.id !== id) {
          return;
        }
        clearTimeout(timer);
        channel.close();
        remember();
        report({ ...e.data, ok: true });
        window.close();
      };
      channel.postMessage({ type: 'files', id, course, files });

      const api = gieschatApi(fetchImpl);
      const waiting = `${plural(files.length, 'item')} from ${course} ${files.length === 1 ? 'is' : 'are'} waiting in this window.`;
      document.querySelectorAll('[data-count]').forEach((node) => (node.textContent = waiting));
      let agents = [];
      let busy = false;
      let toldCanvas = false;

      const cantReach = (text) => {
        byId('error-text').textContent = text;
        show('error', "Couldn't reach GiesChat");
      };

      const renderAgents = () => {
        const last = recall().agentId;
        const preselect = agents.some((agent) => agent.agent_id === last)
          ? last
          : agents[0].agent_id;
        byId('agents').replaceChildren(
          ...agents.map((agent) => {
            const input = el('input', { type: 'radio', name: 'agent', value: agent.agent_id });
            input.checked = agent.agent_id === preselect;
            const details = [agent.course, agent.agent_id === last ? 'used last time' : null]
              .filter(Boolean)
              .join(' · ');
            return el('label', { class: 'agent' }, [
              input,
              el('span', {}, [
                el('b', {}, [agent.name]),
                details ? el('span', { class: 'sep' }, [', ']) : null,
                details ? el('small', {}, [details]) : null,
              ]),
            ]);
          }),
        );
        byId('add').textContent = `Add ${plural(files.length, 'item')}`;
      };

      const choose = async ({ quiet = false } = {}) => {
        if (!toldCanvas) {
          toldCanvas = true;
          opener.postMessage({ type: MESSAGES.choosing }, canvasOrigin);
        }
        if (!quiet) {
          show('checking', 'Finding your agents');
        }
        try {
          if (!(await api.signIn())) {
            show('signedout', 'Sign in to choose an agent');
            return;
          }
          agents = editableAgents(await api.listAgents());
        } catch {
          cantReach(
            "Your list of agents didn't load. Check your connection, then choose Try again.",
          );
          return;
        }
        if (!agents.length) {
          show('noagents', 'No agents yet');
          return;
        }
        renderAgents();
        show('pick', 'Choose an agent');
      };

      const retry = async (button) => {
        if (button.getAttribute('aria-disabled') === 'true') {
          return;
        }
        const before = state;
        button.setAttribute('aria-disabled', 'true');
        try {
          await choose({ quiet: true });
        } finally {
          button.removeAttribute('aria-disabled');
        }
        if (state === before) {
          say(
            before === 'signedout'
              ? 'Still signed out. Finish signing in on the GiesChat tab, then choose Try again.'
              : "Still couldn't reach GiesChat. Wait a moment, then choose Try again.",
          );
        }
      };

      const outcome = ({ agentName, added, replaced, notReplaced, skipped, failed }) => {
        const total = files.length;
        const title =
          added.length === total
            ? `Added ${plural(total, 'item')} to ${agentName}`
            : added.length
              ? `Added ${added.length} of ${plural(total, 'item')} to ${agentName}`
              : `No items were added to ${agentName}`;
        const tone = failed.length || notReplaced.length ? 'warn' : skipped.length ? 'info' : 'ok';
        const lead = failed.length
          ? "Some items couldn't be added."
          : notReplaced.length
            ? "Some older copies couldn't be removed."
            : skipped.length
              ? 'Some items were listed twice.'
              : replaced.length
                ? 'Every item was added, replacing the older copies.'
                : 'Every item was added.';
        const list = (heading, items) =>
          items.length
            ? [
                el('h2', {}, [heading]),
                el(
                  'ul',
                  {},
                  items.map((item) => el('li', {}, [item])),
                ),
              ]
            : [];
        byId('done-title').textContent = title;
        const box = byId('outcome');
        box.className = `box ${tone}`;
        box.replaceChildren(
          el('p', {}, [lead]),
          ...list('Replaced the older copy of', replaced),
          ...list(
            'Older copy still there: it now appears twice in GiesChat, so remove the first one',
            notReplaced,
          ),
          ...list('Listed twice, so skipped', skipped),
          ...list(
            "Couldn't add",
            failed.map(({ name, reason }) => `${name}: ${reason}`),
          ),
        );
        return title;
      };

      const add = async (agent) => {
        if (busy) {
          return;
        }
        busy = true;
        const bar = byId('bar');
        const line = byId('busy-line');
        byId('busy-title').textContent = `Adding ${plural(files.length, 'item')} to ${agent.name}`;
        line.textContent = `Checking what ${agent.name} already has…`;
        bar.value = 0;
        show('busy', `Adding ${plural(files.length, 'item')}`);
        say(`Adding ${plural(files.length, 'item')}. Keep this window open until it finishes.`);
        let plan;
        try {
          plan = planUpload(files, await api.agentFiles(agent.agent_id));
        } catch {
          busy = false;
          cantReach(`GiesChat didn't answer while opening ${agent.name}. Nothing was added yet.`);
          return;
        }
        const added = [];
        const failed = [...plan.failed];
        const stale = [];
        bar.max = Math.max(plan.accepted.length, 1);
        let lastSaid = Date.now();
        // ponytail: one upload at a time keeps progress honest and stays under the upload limiter; parallelize if large sends feel slow
        for (const [index, file] of plan.accepted.entries()) {
          line.textContent = `Adding ${index + 1} of ${plan.accepted.length}…`;
          try {
            await api.upload(agent.agent_id, file);
            added.push(file.name);
            stale.push(...(plan.older.get(file.name) || []));
          } catch (error) {
            failed.push({ name: file.name, reason: error.message });
          }
          bar.value = index + 1;
          if (Date.now() - lastSaid >= PROGRESS_EVERY_MS) {
            lastSaid = Date.now();
            say(`${index + 1} of ${plan.accepted.length} added.`);
          }
        }
        /** Only older copies whose new copy was saved, so a failed upload never costs the agent a document. */
        const staleNames = [...new Set(stale.map((file) => file.filename))];
        let replaced = [];
        let notReplaced = [];
        if (stale.length > 0) {
          line.textContent = 'Removing the older copies…';
          try {
            await api.detach(agent.agent_id, stale);
            replaced = staleNames;
          } catch {
            notReplaced = staleNames;
          }
        }
        const result = {
          agentId: agent.agent_id,
          agentName: agent.name,
          added,
          replaced,
          notReplaced,
          skipped: plan.skipped,
          failed,
        };
        remember(agent.agent_id);
        report({ ok: true, via: 'picker', ...result });
        byId('open-agent').setAttribute(
          'href',
          `/admin?agent=${encodeURIComponent(agent.agent_id)}`,
        );
        show('done', outcome(result));
      };

      byId('pick').addEventListener('submit', (event) => {
        event.preventDefault();
        const picked = event.currentTarget.querySelector('input[name="agent"]:checked');
        const agent = agents.find((row) => row.agent_id === picked?.value);
        if (agent) {
          void add(agent);
        }
      });
      document
        .querySelectorAll('[data-retry]')
        .forEach((button) => button.addEventListener('click', () => void retry(button)));
      document.querySelectorAll('[data-cancel]').forEach((button) =>
        button.addEventListener('click', () => {
          report({ ok: false, reason: 'cancelled' });
          window.close();
        }),
      );
      window.addEventListener('focus', () => {
        if (state === 'signedout') {
          void retry(document.querySelector('[data-state="signedout"] [data-retry]'));
        }
      });
    };
    window.addEventListener('message', onFiles);
    [...CANVAS_ORIGINS, FAKE_CANVAS]
      .filter((origin) => isCanvasOrigin(origin, host))
      .forEach((origin) => opener.postMessage({ type: MESSAGES.relayReady }, origin));
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {
      CANVAS_ORIGINS,
      CHANNEL,
      ACK_TIMEOUT_MS,
      DOCUMENT_LIMIT,
      MEMORY_KEY,
      MESSAGES,
      isCanvasOrigin,
      courseUrl,
      editableAgents,
      planUpload,
      relay,
    };
  } else {
    relay();
  }
})();
