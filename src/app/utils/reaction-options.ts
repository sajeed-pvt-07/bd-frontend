/** One emoji choice on the write-back page, with what it means (shown on hover / long-press). */
export interface ReactionOption {
  emoji: string;
  label: string;
}

/**
 * Reads the write-back-reaction-options config: one option per line as "emoji | label".
 * The label is optional; blank lines and repeated emojis are skipped. The server reads
 * the same format to accept a reaction, so keep the two in step.
 */
export function parseReactionOptions(raw: string | undefined): ReactionOption[] {
  const seen = new Set<string>();
  const options: ReactionOption[] = [];
  for (const line of (raw ?? '').split(/\r?\n/)) {
    const bar = line.indexOf('|');
    const emoji = (bar < 0 ? line : line.slice(0, bar)).trim();
    const label = bar < 0 ? '' : line.slice(bar + 1).trim();
    if (!emoji || seen.has(emoji)) continue;
    seen.add(emoji);
    options.push({ emoji, label });
  }
  return options;
}
