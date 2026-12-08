import { BlowGate } from './blow-detector';

const FRAME = 1 / 60;
type Sound = { rms: number; lowRatio: number };
const SILENCE: Sound = { rms: 0, lowRatio: 0 };
const QUIET_ROOM: Sound = { rms: 0.003, lowRatio: 1 };
/** A fan or AC: steady and low-pitched, like a blow, but it never changes. */
const FAN: Sound = { rms: 0.02, lowRatio: 2.5 };
const SMALL_PUFF: Sound = { rms: 0.04, lowRatio: 3 };
const TALKING: Sound = { rms: 0.06, lowRatio: 0.9 };

/** Feeds the same sound for a while; true if it counted as a blow. */
function play(gate: BlowGate, sound: Sound, seconds: number): boolean {
  let blown = false;
  for (let t = 0; t < seconds; t += FRAME) blown = gate.feed(sound.rms, sound.lowRatio, FRAME).blown || blown;
  return blown;
}

describe('BlowGate', () => {
  it('blows the candles out with a small, natural puff', () => {
    const gate = new BlowGate();
    play(gate, QUIET_ROOM, 1);
    expect(play(gate, SMALL_PUFF, 0.4)).toBeTrue();
  });

  it('never blows them out by itself in a room with a fan or AC', () => {
    const gate = new BlowGate();
    expect(play(gate, SILENCE, 0.1)).toBeFalse();
    expect(play(gate, FAN, 5)).toBeFalse();
  });

  it('still hears a real blow over the fan', () => {
    const gate = new BlowGate();
    play(gate, FAN, 1);
    expect(play(gate, { rms: 0.1, lowRatio: 3 }, 0.4)).toBeTrue();
  });

  it('works when she blows before the mic has settled: the next puff counts', () => {
    const gate = new BlowGate();
    play(gate, SILENCE, 0.1);
    play(gate, SMALL_PUFF, 1);
    play(gate, QUIET_ROOM, 1.5);
    expect(play(gate, SMALL_PUFF, 0.4)).toBeTrue();
  });

  it('ignores talking and a tiny tick', () => {
    const gate = new BlowGate();
    play(gate, QUIET_ROOM, 1);
    expect(play(gate, TALKING, 2)).toBeFalse();
    expect(play(gate, SMALL_PUFF, 0.1)).toBeFalse();
  });
});
