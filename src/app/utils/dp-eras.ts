/** One of her DPs (the DP eras list, used by the museum, mosaic and snow globe). */
export interface DpEra {
  image: string;
  caption: string;
  when: string;
  /** Optional funny museum-plaque line. */
  note: string;
  /** Hung in the 3D museum hall (default yes). */
  museum: boolean;
  /** One of the DPs in the gift-shop snow globe (default no). */
  shop: boolean;
}

/** Reads the dp-eras config: one DP per line as "image URL | caption | when | plaque note | museum yes/no | shop yes/no". */
export function parseDpEras(raw: string | undefined): DpEra[] {
  const eras: DpEra[] = [];
  for (const line of (raw ?? '').split(/\r?\n/)) {
    const [image = '', caption = '', when = '', note = '', museum = '', shop = ''] = line.split('|').map((part) => part.trim());
    if (!/^https?:\/\//i.test(image)) continue;
    eras.push({ image, caption, when, note, museum: museum.toLowerCase() !== 'no', shop: shop.toLowerCase() === 'yes' });
  }
  return eras;
}

/** The DPs for the gift-shop globe: the ticked ones (max 10), or 10 random ones when none are ticked. */
export function giftShopDps(eras: DpEra[], max = 10): DpEra[] {
  const ticked = eras.filter((era) => era.shop);
  if (ticked.length) return ticked.slice(0, max);
  return [...eras].sort(() => Math.random() - 0.5).slice(0, max);
}
