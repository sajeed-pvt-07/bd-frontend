import { JOURNEY_STAGES, isResumable, progressOf, stageOf } from './journey';

describe('journey', () => {
  it('maps pages to stages', () => {
    expect(stageOf('/')).toBe('home');
    expect(stageOf('/home')).toBe('home');
    expect(stageOf('/birthday-celebration')).toBe('birthday-celebration');
    expect(stageOf('/user-selection')).toBe('seasons');
    expect(stageOf('/greeting/emi')).toBe('seasons');
    expect(stageOf('/timeline/emi?x=1#top')).toBe('seasons');
    expect(stageOf('/party')).toBe('party');
    expect(stageOf('/admin')).toBeNull();
  });

  it('fills the bar stage by stage, and through the seasons as they are watched', () => {
    const total = JOURNEY_STAGES.length;
    expect(progressOf('home')).toBeCloseTo(1 / total);
    expect(progressOf('party')).toBe(1);
    expect(progressOf('seasons', 0, 4)).toBeCloseTo(2.15 / total);
    expect(progressOf('seasons', 2, 4)).toBeCloseTo(2.5 / total);
    expect(progressOf('seasons', 4, 4)).toBeCloseTo(3 / total);
    expect(progressOf('seasons', 4, 4)).toBeLessThan(progressOf('next-season'));
  });

  it('offers "continue" only from the seasons on', () => {
    expect(isResumable('home')).toBeFalse();
    expect(isResumable('birthday-celebration')).toBeFalse();
    expect(isResumable('seasons')).toBeTrue();
    expect(isResumable('party')).toBeTrue();
    expect(isResumable(null)).toBeFalse();
  });
});
