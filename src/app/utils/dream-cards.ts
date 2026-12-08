/** One "episode" on the next-season page: one of her dreams. */
export interface DreamCard {
  emoji: string;
  title: string;
  text: string;
  /** When she said it; shown behind the card's ⓘ. Empty hides the ⓘ. */
  when: string;
}

/**
 * Reads the next-season-cards config: one card per line as "emoji | title | text | when".
 * "when" is optional. Blank lines, and lines without a title, are skipped.
 */
export function parseDreamCards(raw: string | undefined): DreamCard[] {
  const cards: DreamCard[] = [];
  for (const line of (raw ?? '').split(/\r?\n/)) {
    const [emoji = '', title = '', text = '', ...rest] = line.split('|').map((part) => part.trim());
    // A "|" inside the when-note shouldn't cut it short.
    const when = rest.join(' | ').trim();
    if (!title) continue;
    cards.push({ emoji, title, text, when });
  }
  return cards;
}
