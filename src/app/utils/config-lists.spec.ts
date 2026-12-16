import { listSchemaFor, missingFields, parseList, serializeList } from './config-lists';
import { parseDreamCards } from './dream-cards';
import { parseReactionOptions } from './reaction-options';

describe('config lists', () => {
  const cards = listSchemaFor('next-season-cards')!;
  const notes = listSchemaFor('open-when-notes')!;
  const phrases = listSchemaFor('thank-you-phrases')!;
  const reactions = listSchemaFor('write-back-reaction-options')!;

  it('reads and writes phrases one per line, skipping blank lines', () => {
    const items = parseList(phrases, 'One\n\n  Two  \n')!;
    expect(items).toEqual([{ text: 'One' }, { text: 'Two' }]);
    expect(serializeList(phrases, items)).toBe('One\nTwo');
  });

  it('round-trips next-season cards in the format the page reads', () => {
    const value = '🌍 | Trip | Somewhere new. | When I asked | about trips\n🥳 | Party | Overdue.';
    const items = parseList(cards, value)!;
    expect(items[0]['when']).toBe('When I asked | about trips');
    expect(items[1]['when']).toBe('');
    const saved = serializeList(cards, items);
    expect(saved).toBe('🌍 | Trip | Somewhere new. | When I asked | about trips\n🥳 | Party | Overdue.');
    expect(parseDreamCards(saved).map((card) => card.title)).toEqual(['Trip', 'Party']);
  });

  it('keeps one card per line: line breaks become spaces and a "|" in a title becomes "/"', () => {
    const saved = serializeList(cards, [{ emoji: '🎒', title: 'Home | away', text: 'Line one\nline two', when: '' }]);
    expect(saved).toBe('🎒 | Home / away | Line one line two');
  });

  it('writes reaction options the write-back page can read', () => {
    const saved = serializeList(reactions, [{ emoji: '😂', label: 'Hasi' }, { emoji: '🎉', label: '' }]);
    expect(parseReactionOptions(saved)).toEqual([{ emoji: '😂', label: 'Hasi' }, { emoji: '🎉', label: '' }]);
  });

  it('keeps open-when ids, and gives new notes a unique one', () => {
    const items = parseList(notes, '[{"id":"smile","prompt":"Open when you need a smile","title":"T","message":"M"}]')!;
    items.push({ prompt: 'Open when you need a smile', title: 'T2', message: 'M2' });
    const saved = JSON.parse(serializeList(notes, items));
    expect(saved.map((note: { id: string }) => note.id)).toEqual(['smile', 'you-need-a-smile']);
    expect(saved[1]).toEqual({ id: 'you-need-a-smile', prompt: 'Open when you need a smile', title: 'T2', message: 'M2' });
  });

  it('gives up (raw text instead) when the notes are not a JSON list', () => {
    expect(parseList(notes, '{ broken')).toBeNull();
    expect(parseList(notes, '{"id":"x"}')).toBeNull();
  });

  it('lists required fields that are empty', () => {
    expect(missingFields(cards, [{ emoji: '🎒', title: '', text: 'x', when: '' }])).toEqual(['Card 1: Title']);
  });

  it('round-trips gifts with an optional weight and image', () => {
    const gifts = listSchemaFor('lucky-draw-gifts')!;
    const value = '🎧 | Earphones |  | https://x.dev/gifts/e.jpg\n📚 | Books';
    const items = parseList(gifts, value)!;
    expect(items[0]).toEqual({ emoji: '🎧', gift: 'Earphones', weight: '', image: 'https://x.dev/gifts/e.jpg', why: '', choices: '' });
    expect(items[1]).toEqual({ emoji: '📚', gift: 'Books', weight: '', image: '', why: '', choices: '' });
    expect(serializeList(gifts, items)).toBe(value);
    expect(missingFields(gifts, [{ emoji: '', gift: 'Socks', weight: '', image: '' }])).toEqual([]);
    expect(gifts.fields.find((f) => f.key === 'image')?.image).toBe('gifts');
  });

  it('has an image field for DP eras', () => {
    const eras = listSchemaFor('dp-eras')!;
    expect(eras.fields[0].image).toBe('dp-eras');
    expect(missingFields(eras, [{ image: '', caption: 'cat era', when: '' }])).toEqual(['DP 1: Image']);
  });
});
