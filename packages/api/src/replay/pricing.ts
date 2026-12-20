/** Claude Opus 5.5, USD per million tokens. */
const RATES = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

export type ClaudeUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

export function costOf(usage: ClaudeUsage): number {
  return (
    (usage.input_tokens * RATES.input +
      usage.output_tokens * RATES.output +
      (usage.cache_read_input_tokens ?? 0) * RATES.cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * RATES.cacheWrite) /
    1_000_000
  );
}
