import { parseGifts, sliceAt, slicePath, stopRotation } from './lucky-draw';
import { giftShopDps, parseDpEras } from './dp-eras';

describe('lucky draw', () => {
  it('reads gifts like the server does', () => {
    const gifts = parseGifts('🎧 | Earphones | | https://x.dev/gifts/e.jpg\n📚 | Books\n\n | \n🍫 | Chocolates | 2\n🎈 | Gone | 0\n🧸 | Teddy | abc');
    expect(gifts.map((g) => g.name)).toEqual(['Earphones', 'Books', 'Chocolates', 'Teddy']);
    expect(gifts[0].image).toBe('https://x.dev/gifts/e.jpg');
    expect(gifts[1].image).toBeNull();
    expect(gifts[2].weight).toBe(2);
    expect(gifts[3].weight).toBe(1);
  });

  it('reads the why line and the comma-separated choices', () => {
    const [card] = parseGifts('🛍️ | Gift card | | | Buy what you like | Store A,  Store B ,, Store C');
    expect(card.why).toBe('Buy what you like');
    expect(card.choices).toEqual(['Store A', 'Store B', 'Store C']);
    expect(card.image).toBeNull();
  });

  it('stops with the pointer inside the winning slice, always moving forward', () => {
    for (const count of [1, 2, 3, 5, 8]) {
      for (let index = 0; index < count; index++) {
        for (const jitter of [0, 0.5, 0.999]) {
          for (const from of [0, 123, 4000]) {
            const to = stopRotation(index, count, jitter, from);
            expect(to).toBeGreaterThan(from + 6 * 360 - 1);
            expect(sliceAt(to, count)).toBe(index);
          }
        }
      }
    }
  });

  it('draws slices', () => {
    expect(slicePath(0, 4, 100)).toMatch(/^M 100 100 L 100.00 0.00 A 100 100 0 0 1 200.00 100.00 Z$/);
    expect(slicePath(0, 1, 100)).toContain('A 100 100');
  });
});

describe('dp eras', () => {
  it('reads one DP per line and skips lines without an image link', () => {
    expect(parseDpEras('https://x.dev/dp-eras/cat.jpg | the sleepy cat era | Mar 2024 | Experts still confused\nno link | x\n\nhttps://x.dev/dp-eras/b.jpg | bunny')).toEqual([
      { image: 'https://x.dev/dp-eras/cat.jpg', caption: 'the sleepy cat era', when: 'Mar 2024', note: 'Experts still confused', museum: true, shop: false },
      { image: 'https://x.dev/dp-eras/b.jpg', caption: 'bunny', when: '', note: '', museum: true, shop: false },
    ]);
  });
});

describe('DP museum flags', () => {
  it('reads the museum / gift-shop ticks (museum defaults to yes, shop to no)', () => {
    const eras = parseDpEras('https://x/1.jpg | a\nhttps://x/2.jpg | b |  |  | no | yes');
    expect(eras.map((e) => [e.museum, e.shop])).toEqual([[true, false], [false, true]]);
  });

  it('uses the ticked gift-shop DPs (max 10), else 10 random ones', () => {
    const era = (n: number, shop = false) => ({ image: `https://x/${n}.jpg`, caption: '', when: '', note: '', museum: true, shop });
    const all = Array.from({ length: 30 }, (_, i) => era(i, i % 2 === 0));
    expect(giftShopDps(all).length).toBe(10);
    expect(giftShopDps(all).every((e) => e.shop)).toBeTrue();
    const none = Array.from({ length: 30 }, (_, i) => era(i));
    expect(giftShopDps(none).length).toBe(10);
  });
});
