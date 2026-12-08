import { parseReactionOptions } from './reaction-options';

describe('parseReactionOptions', () => {
  it('splits each line into an emoji and its label', () => {
    expect(parseReactionOptions('😂 | Hasi nahi ruki\r\n🥹|Thoda emotional ho gaye')).toEqual([
      { emoji: '😂', label: 'Hasi nahi ruki' },
      { emoji: '🥹', label: 'Thoda emotional ho gaye' },
    ]);
  });

  it('allows an emoji without a label (the older one-emoji-per-line format)', () => {
    expect(parseReactionOptions('🎉\n😭')).toEqual([
      { emoji: '🎉', label: '' },
      { emoji: '😭', label: '' },
    ]);
  });

  it('skips blank lines and repeated emojis, keeping the first', () => {
    expect(parseReactionOptions('\n😂 | one\n  \n😂 | two\n')).toEqual([{ emoji: '😂', label: 'one' }]);
  });

  it('keeps a bar inside the label', () => {
    expect(parseReactionOptions('🤯 | a | b')).toEqual([{ emoji: '🤯', label: 'a | b' }]);
  });

  it('returns nothing for a missing config', () => {
    expect(parseReactionOptions(undefined)).toEqual([]);
  });
});
