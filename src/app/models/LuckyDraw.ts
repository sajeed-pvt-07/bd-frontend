/** The lucky-draw spin as the server returns it (practice: an admin-browser spin, not saved). */
export interface LuckyDrawResult {
  giftIndex: number;
  emoji?: string;
  gift: string;
  imageUrl?: string | null;
  spunAt?: string;
  practice?: boolean;
  /** Her pick, for a gift with choices. */
  choice?: string | null;
}
