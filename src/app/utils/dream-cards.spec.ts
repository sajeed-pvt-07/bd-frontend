import { parseDreamCards } from './dream-cards';

describe('parseDreamCards', () => {
  it('splits each line into emoji, title, text and when', () => {
    expect(parseDreamCards('🌍 | Trip | Somewhere new. | Last summer\r\n📚|Books|Reading.|')).toEqual([
      { emoji: '🌍', title: 'Trip', text: 'Somewhere new.', when: 'Last summer' },
      { emoji: '📚', title: 'Books', text: 'Reading.', when: '' },
    ]);
  });

  it('keeps a "|" inside the when-note', () => {
    expect(parseDreamCards('😎 | Chill | Vibes | Call | 2 am')[0].when).toBe('Call | 2 am');
  });

  it('skips blank lines and lines without a title', () => {
    expect(parseDreamCards('\n🎒\n  \n🎒 |  | text\n')).toEqual([]);
    expect(parseDreamCards(undefined)).toEqual([]);
  });
});
