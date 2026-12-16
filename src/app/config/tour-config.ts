/**
 * Where each tour step points. The words live in configs (admin → Configs), not here:
 * config `tour-<name>` has one line per step, in this order, as "Title | Text".
 * A line that is "-" or blank skips that step. Steps whose element isn't on the page are skipped too.
 */
export type TourSide = 'top' | 'bottom' | 'left' | 'right' | 'over';
export type TourAlign = 'start' | 'center' | 'end';

export interface TourAnchor {
  element: string;
  side: TourSide;
  align: TourAlign;
}

export type TourName =
  | 'welcome'
  | 'birthday-celebration'
  | 'cake'
  | 'user-selection'
  | 'greeting'
  | 'timeline'
  | 'next-season'
  | 'thank-you'
  | 'thank-you-fallback'
  | 'write-back'
  | 'open-when'
  | 'open-when-empty'
  | 'party'
  | 'dp-eras'
  | 'lucky-draw';

const at = (element: string, side: TourSide = 'bottom', align: TourAlign = 'center'): TourAnchor => ({ element, side, align });

export const TOUR_LAYOUTS: Record<TourName, TourAnchor[]> = {
  welcome: [at('body', 'over'), at('.music-player-toggle', 'left', 'start'), at('.theme-toggle', 'bottom', 'end')],
  'birthday-celebration': [at('.instructions'), at('.balloon-field')],
  cake: [at('.cake-stage', 'over'), at('.cake-panel', 'top')],
  'user-selection': [at('.selection-title'), at('app-story-bar'), at('.users')],
  greeting: [at('.greeting-card'), at('.profile-orbit'), at('.continue-button', 'top')],
  timeline: [
    at('.memory-header'),
    at('.timeline-scroll-cue'),
    at('.special-section'),
    at('.timeline-card', 'right'),
    at('.back-button', 'bottom', 'start'),
    at('.timeline-ending', 'top'),
  ],
  'next-season': [at('.season-header'), at('.dream-tile'), at('.dream-info', 'left'), at('.season-actions', 'top')],
  'thank-you': [at('.thank-you-wheel', 'over'), at('.wheel-center'), at('.thank-you-actions', 'top')],
  'thank-you-fallback': [at('.thank-you-page', 'over')],
  'write-back': [at('.write-back-card', 'top'), at('.write-back-actions', 'top')],
  'open-when': [at('.notes-header'), at('.note-card'), at('.notes-navigation', 'top')],
  'open-when-empty': [at('.notes-header'), at('.notes-navigation', 'top')],
  'dp-eras': [at('.mosaic-header'), at('.mosaic-stage'), at('.mosaic-actions', 'top')],
  'lucky-draw': [at('.lucky-header'), at('.wheel-area'), at('.lucky-actions', 'top')],
  party: [at('.party-header'), at('.party-turntable'), at('.party-playlist', 'top'), at('.party-confetti', 'top')],
};
