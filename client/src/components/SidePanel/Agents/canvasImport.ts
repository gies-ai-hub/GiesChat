export const CANVAS_CHANNEL = 'gieschat-canvas-import';
export const CANVAS_URL = 'https://canvas.illinois.edu/';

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

/** The `javascript:` link a professor drags to the bookmarks bar; it loads the Canvas script from this origin. */
export function bookmarkletHref(origin: string): string {
  return `javascript:void(function(){var s=document.createElement('script');s.src='${origin}/canvas-import.js?v='+Date.now();document.body.appendChild(s)}())`.replace(
    /\s/g,
    '',
  );
}

type PartitionParams = {
  incoming: File[];
  existingNames: Set<string>;
  remaining: number;
  validate: (file: File) => string | null;
  limitReason: string;
};

type Partitioned = { accepted: File[]; skipped: string[]; failed: CanvasFailure[] };

export function partitionIncoming({
  incoming,
  existingNames,
  remaining,
  validate,
  limitReason,
}: PartitionParams): Partitioned {
  const seen = new Set(existingNames);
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
      if (out.accepted.length >= remaining) {
        out.failed.push({ name: file.name, reason: limitReason });
        return out;
      }
      out.accepted.push(file);
      return out;
    },
    { accepted: [], skipped: [], failed: [] },
  );
}
