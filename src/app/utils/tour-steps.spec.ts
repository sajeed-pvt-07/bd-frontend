import { buildTourSteps } from './tour-steps';
import { TourAnchor } from '../config/tour-config';

const anchors: TourAnchor[] = [
  { element: 'body', side: 'over', align: 'center' },
  { element: '.a', side: 'bottom', align: 'center' },
  { element: '.b', side: 'top', align: 'start' },
];

describe('buildTourSteps', () => {
  it('pairs lines with anchors in order', () => {
    const steps = buildTourSteps(anchors, 'Hi | there\nA | first\nB | second');
    expect(steps.map((s) => s.popover.title)).toEqual(['Hi', 'A', 'B']);
    expect(steps[2]).toEqual({ element: '.b', popover: { title: 'B', description: 'second', side: 'top', align: 'start' } });
  });

  it('skips "-" lines and missing lines without shifting the rest', () => {
    const steps = buildTourSteps(anchors, 'Hi | there\n-');
    expect(steps.map((s) => s.element)).toEqual(['body']);
    expect(buildTourSteps(anchors, '-\n\nB | x').map((s) => s.element)).toEqual(['.b']);
  });

  it('skips steps whose element is not on the page (body always counts)', () => {
    const steps = buildTourSteps(anchors, 'Hi | there\nA | x\nB | y', (selector) => selector === '.b');
    expect(steps.map((s) => s.element)).toEqual(['body', '.b']);
  });

  it('keeps everything after the first bar as the text', () => {
    expect(buildTourSteps(anchors, 'T | a | b')[0].popover.description).toBe('a | b');
  });

  it('returns nothing when the config is missing', () => {
    expect(buildTourSteps(anchors, undefined)).toEqual([]);
  });
});
