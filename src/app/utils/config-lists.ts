/**
 * Configs that hold a list (thank-you phrases, open-when notes, next-season cards, reaction
 * emojis). Admin edits them as a list of items (add, edit, remove, drag to reorder) instead of
 * raw text, and saves them back in the exact format the site reads.
 */
export interface ListField {
  key: string;
  label: string;
  /** A textarea instead of a one-line input. */
  multiline?: boolean;
  optional?: boolean;
  /** A narrow input (an emoji). */
  narrow?: boolean;
  /** An image link, with an upload button that puts the image in this folder of the images bucket. */
  image?: 'greetings' | 'dp-eras' | 'gifts';
  /**
   * A yes/no tick, saved as "yes" / "no" (blank means defaultOn). With max, admin shows
   * "7 / 10 (3 left)" and stops more being ticked.
   */
  toggle?: { defaultOn: boolean; max?: number };
}

export interface ListSchema {
  configKey: string;
  /** What one item is called: "phrase", "note"… */
  itemName: string;
  hint: string;
  /**
   * lines: one item per line (one field).
   * pipes: one item per line, fields joined with " | " (the last field may contain "|").
   * json: a JSON array of objects; open-when notes also need a unique "id".
   */
  format: 'lines' | 'pipes' | 'json';
  fields: ListField[];
}

export type ListItem = Record<string, string>;

export const CONFIG_LISTS: ListSchema[] = [
  {
    configKey: 'thank-you-phrases',
    itemName: 'phrase',
    hint: 'The phrases around the thank-you wheel, in this order.',
    format: 'lines',
    fields: [{ key: 'text', label: 'Phrase' }],
  },
  {
    configKey: 'open-when-notes',
    itemName: 'note',
    hint: 'The Open When notes, in this order.',
    format: 'json',
    fields: [
      { key: 'prompt', label: 'Card text (Open when…)' },
      { key: 'title', label: 'Note title' },
      { key: 'message', label: 'Note message', multiline: true },
    ],
  },
  {
    configKey: 'next-season-cards',
    itemName: 'card',
    hint: 'The dream cards on the next-season page (EP 1, EP 2… in this order). The ⓘ note is hidden when "When she told me" is empty.',
    format: 'pipes',
    fields: [
      { key: 'emoji', label: 'Emoji', narrow: true },
      { key: 'title', label: 'Title' },
      { key: 'text', label: 'Text (back of the card)', multiline: true },
      { key: 'when', label: 'When she told me (ⓘ note)', multiline: true, optional: true },
    ],
  },
  {
    configKey: 'write-back-reaction-options',
    itemName: 'emoji',
    hint: 'The emojis on the write-back page, in this order. The label shows on hover / long-press.',
    format: 'pipes',
    fields: [
      { key: 'emoji', label: 'Emoji', narrow: true },
      { key: 'label', label: 'Label', optional: true },
    ],
  },
  {
    configKey: 'dp-eras',
    itemName: 'DP',
    hint: 'Her DPs, in the order the museum shows them (the mosaic uses all of them; the first one is also the lucky-draw wheel\'s centre). Untick "In the museum hall" to hide one from the hall; tick up to 10 for the gift-shop snow globe (none ticked = 10 random). The page is skipped while this is empty.',
    format: 'pipes',
    fields: [
      { key: 'image', label: 'Image', image: 'dp-eras' },
      { key: 'caption', label: 'Caption (the era)', optional: true },
      { key: 'when', label: 'When', optional: true },
      { key: 'note', label: 'Museum plaque note (a funny line)', optional: true },
      { key: 'museum', label: '🏛️ In the museum hall', optional: true, toggle: { defaultOn: true } },
      { key: 'shop', label: '🎁 In the gift-shop globe', optional: true, toggle: { defaultOn: false, max: 10 } },
    ],
  },
  {
    configKey: 'lucky-draw-gifts',
    itemName: 'gift',
    hint: 'The gifts in the lucky draw (cards, wheel, gacha or claw). Weight is the chance (blank = 1, 2 = twice as likely). Image: upload one (a tall picture, about 6:7, looks best on the cards). "Why" shows when she hovers or taps a gift, and on her result card. New gifts go at the end of the list. Choices (comma-separated, e.g. Amazon, Flipkart, Myntra) let her pick or type one after winning that gift; you get her pick on Telegram. The server picks; her first spin is final.',
    format: 'pipes',
    fields: [
      { key: 'emoji', label: 'Emoji', narrow: true, optional: true },
      { key: 'gift', label: 'Gift' },
      { key: 'weight', label: 'Weight', narrow: true, optional: true },
      { key: 'image', label: 'Image', image: 'gifts', optional: true },
      { key: 'why', label: 'Why this gift (shows on hover and on her result card)', multiline: true, optional: true },
      { key: 'choices', label: 'Choices she can pick from (comma-separated)', optional: true },
    ],
  },
];

export function listSchemaFor(configKey: string): ListSchema | undefined {
  return CONFIG_LISTS.find((schema) => schema.configKey === configKey.trim());
}

/** Whether a toggle field is on for this value ("yes" / "no"; blank = the field's default). */
export function toggleOn(field: ListField, value: string | undefined): boolean {
  const v = (value ?? '').trim().toLowerCase();
  if (!v) return !!field.toggle?.defaultOn;
  return v === 'yes';
}

export function emptyItem(schema: ListSchema): ListItem {
  return Object.fromEntries(schema.fields.map((field) => [field.key, '']));
}

/** The items in a config value, or null when it can't be read as this list (edit it as raw text). */
export function parseList(schema: ListSchema, value: string | undefined): ListItem[] | null {
  const raw = value ?? '';
  if (schema.format === 'json') {
    if (!raw.trim()) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'object' && item !== null)) return null;
      // Keep every property (id included); fields shown in the editor become strings.
      return parsed.map((item: Record<string, unknown>) => {
        const copy: ListItem = {};
        for (const [key, val] of Object.entries(item)) copy[key] = val == null ? '' : String(val);
        for (const field of schema.fields) copy[field.key] ??= '';
        return copy;
      });
    } catch {
      return null;
    }
  }
  const items: ListItem[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (schema.format === 'lines') {
      items.push({ [schema.fields[0].key]: line.trim() });
      continue;
    }
    const parts = line.split('|').map((part) => part.trim());
    const item: ListItem = {};
    schema.fields.forEach((field, i) => {
      const isLast = i === schema.fields.length - 1;
      item[field.key] = (isLast ? parts.slice(i).join(' | ') : parts[i] ?? '').trim();
    });
    items.push(item);
  }
  return items;
}

/** Fields that must be filled but aren't, as "Card 2: Title". Empty when the list can be saved. */
export function missingFields(schema: ListSchema, items: ListItem[]): string[] {
  const missing: string[] = [];
  items.forEach((item, i) => {
    for (const field of schema.fields) {
      if (!field.optional && !(item[field.key] ?? '').trim()) {
        missing.push(`${capitalize(schema.itemName)} ${i + 1}: ${field.label}`);
      }
    }
  });
  return missing;
}

/** The config value for these items, in the format the site reads. */
export function serializeList(schema: ListSchema, items: ListItem[]): string {
  if (schema.format === 'json') {
    const used = new Set<string>();
    const notes = items.map((item) => {
      const note: Record<string, string> = { ...item };
      for (const field of schema.fields) note[field.key] = (note[field.key] ?? '').trim();
      // A new note gets an id from its card text; ids stay unique.
      let id = (note['id'] ?? '').trim() || slug(note[schema.fields[0].key]) || 'note';
      const base = id;
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      return { id, ...withoutId(note) };
    });
    return JSON.stringify(notes, null, 2);
  }
  return items
    .map((item) =>
      schema.fields
        .map((field, i) => {
          // One item per line: line breaks become spaces, and only the last field may hold a "|".
          let text = (item[field.key] ?? '').replace(/\s*\r?\n\s*/g, ' ').trim();
          if (schema.format === 'pipes' && i < schema.fields.length - 1) text = text.replace(/\|/g, '/');
          return text;
        })
        .join(' | ')
        .replace(/(\s\|\s)+$/, ''),
    )
    .join('\n');
}

function withoutId(note: Record<string, string>): Record<string, string> {
  const { id: _id, ...rest } = note;
  return rest;
}

function slug(text: string | undefined): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/^open when\s*/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
