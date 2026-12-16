/**
 * The journey's stages, in order, for the progress bar and "continue where you left off".
 * The seasons (picking a profile, its greeting, its timeline) count as one stage.
 */
export const JOURNEY_STAGES = [
  'home',
  'birthday-celebration',
  'seasons',
  'next-season',
  'dp-eras',
  'thank-you',
  'write-back',
  'lucky-draw',
  'party',
  // The end: the notes to keep coming back to.
  'open-when',
] as const;

export type JourneyStage = (typeof JOURNEY_STAGES)[number];

/** "/timeline/emi?x=1" → "seasons"; null for pages outside the journey (admin…). */
export function stageOf(url: string): JourneyStage | null {
  const first = url.split(/[?#]/, 1)[0].split('/').filter(Boolean)[0] ?? 'home';
  if (['user-selection', 'greeting', 'timeline'].includes(first)) return 'seasons';
  if (first === 'cake' || first === 'cake-night') return 'birthday-celebration';
  return (JOURNEY_STAGES as readonly string[]).includes(first) ? (first as JourneyStage) : null;
}

/**
 * How full the bar is, 0–1. Reaching a stage fills it up to that stage; during the seasons it
 * also grows with each season watched (watched / total).
 */
export function progressOf(stage: JourneyStage, seasonsWatched = 0, seasonsTotal = 0): number {
  const index = JOURNEY_STAGES.indexOf(stage);
  const total = JOURNEY_STAGES.length;
  if (stage !== 'seasons') return (index + 1) / total;
  const share = seasonsTotal > 0 ? Math.min(1, seasonsWatched / seasonsTotal) : 0;
  return (index + Math.max(0.15, share)) / total;
}

/** Only worth offering "continue" once she's past the opening (cake) pages. */
export function isResumable(stage: JourneyStage | null): boolean {
  return stage !== null && JOURNEY_STAGES.indexOf(stage) >= JOURNEY_STAGES.indexOf('seasons');
}
