import { TourAnchor } from '../config/tour-config';

export interface TourStep {
  element: string;
  popover: { title: string; description: string; side: TourAnchor['side']; align: TourAnchor['align'] };
}

/**
 * Pairs each anchor with its line from a `tour-<name>` config ("Title | Text", one per step, in order).
 * Skips steps whose line is missing, blank or "-", and steps whose element isn't on the page.
 */
export function buildTourSteps(
  anchors: TourAnchor[],
  raw: string | undefined,
  exists: (selector: string) => boolean = () => true,
): TourStep[] {
  const lines = (raw ?? '').split(/\r?\n/);
  const steps: TourStep[] = [];
  anchors.forEach((anchor, index) => {
    const line = (lines[index] ?? '').trim();
    if (!line || line === '-') return;
    if (anchor.element !== 'body' && !exists(anchor.element)) return;
    const bar = line.indexOf('|');
    const title = (bar < 0 ? line : line.slice(0, bar)).trim();
    const description = bar < 0 ? '' : line.slice(bar + 1).trim();
    steps.push({ element: anchor.element, popover: { title, description, side: anchor.side, align: anchor.align } });
  });
  return steps;
}
