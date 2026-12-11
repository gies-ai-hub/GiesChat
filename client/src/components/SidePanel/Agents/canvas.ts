export const CANVAS_CHANNEL = 'gieschat-canvas-import';
export const CANVAS_URL = 'https://canvas.illinois.edu/';

/** The walkthrough lives on the docs site (shipped and served at /docs). Bump `v` when the file changes: /docs is cached for days. */
const VIDEO_BASE = '/docs/videos/canvas-import';
export const CANVAS_VIDEO = {
  src: `${VIDEO_BASE}.mp4?v=1`,
  captions: `${VIDEO_BASE}.vtt?v=1`,
  poster: `${VIDEO_BASE}.jpg?v=1`,
};

export type CanvasFailure = { name: string; reason: string };

export type CanvasImportResult = {
  agentName: string;
  added: string[];
  skipped: string[];
  failed: CanvasFailure[];
};

export type CanvasChannelMessage =
  | { type: 'armed'; tab: string }
  | { type: 'files'; id: string; course: string; files: File[] }
  | ({ type: 'result'; id: string } & CanvasImportResult);

/** Written by `public/canvas-relay.js` (`MEMORY_KEY`) after each send from Canvas in this browser. */
export const CANVAS_MEMORY_KEY = 'gieschat:canvas-import';
const FAKE_CANVAS = 'http://localhost:3092';

export type CanvasMemory = { courseUrl: string; course: string };

/** The last course sent from this browser, if its address is a course home on a Canvas GiesChat trusts. */
export function readCanvasMemory(
  storage: Pick<Storage, 'getItem'>,
  host: string,
): CanvasMemory | null {
  try {
    const saved = JSON.parse(storage.getItem(CANVAS_MEMORY_KEY) ?? 'null') as {
      courseUrl?: unknown;
      course?: unknown;
    } | null;
    const url = new URL(String(saved?.courseUrl));
    const trusted =
      url.origin === new URL(CANVAS_URL).origin ||
      (host === 'localhost' && url.origin === FAKE_CANVAS);
    if (!trusted || !/^\/courses\/\d+$/.test(url.pathname) || typeof saved?.course !== 'string') {
      return null;
    }
    return saved.course
      ? { courseUrl: `${url.origin}${url.pathname}`, course: saved.course }
      : null;
  } catch {
    return null;
  }
}

/** The `javascript:` link a professor drags to the bookmarks bar; it loads the Canvas script from this origin. */
export function bookmarkletHref(origin: string): string {
  return `javascript:void((function(s){s.src='${origin}/canvas-import.js?v='+Date.now();document.body.appendChild(s)})(document.createElement('script')))`;
}

type PartitionParams = {
  incoming: File[];
  existingNames: Set<string>;
  remaining: number;
  validate: (file: File) => string | null;
  limitReason: string;
};

type Partitioned = {
  accepted: File[];
  /** Accepted names that are already on the agent; the new copy replaces the old one. */
  replaced: string[];
  skipped: string[];
  failed: CanvasFailure[];
};

/**
 * A name already on the agent is replaced, not skipped: professors re-import a Canvas page
 * to fix an older copy, often one saved as an unreadable PDF under the same title.
 * Replacements don't count against `remaining`. A repeat within one batch is still skipped.
 */
export function partitionIncoming({
  incoming,
  existingNames,
  remaining,
  validate,
  limitReason,
}: PartitionParams): Partitioned {
  const seen = new Set<string>();
  return incoming.reduce<Partitioned>(
    (out, file) => {
      if (seen.has(file.name)) {
        out.skipped.push(file.name);
        return out;
      }
      seen.add(file.name);
      const error = validate(file);
      if (error) {
        out.failed.push({ name: file.name, reason: error });
        return out;
      }
      const replaces = existingNames.has(file.name);
      if (!replaces && out.accepted.length - out.replaced.length >= remaining) {
        out.failed.push({ name: file.name, reason: limitReason });
        return out;
      }
      out.accepted.push(file);
      if (replaces) {
        out.replaced.push(file.name);
      }
      return out;
    },
    { accepted: [], replaced: [], skipped: [], failed: [] },
  );
}
