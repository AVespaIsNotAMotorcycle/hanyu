import { describe, expect, it } from 'vitest';
import {
  audioKeyLevel,
  exerciseLevel,
  exerciseLocked,
  isPaidPlan,
  levelLocked,
} from './plans.js';

const now = new Date('2026-12-20T12:00:00Z');

describe('isPaidPlan', () => {
  it('is false for free, true for lifetime, and follows the end date otherwise', () => {
    expect(isPaidPlan({ kind: 'free' }, now)).toBe(false);
    expect(isPaidPlan({ kind: 'lifetime' }, now)).toBe(true);
    expect(isPaidPlan({ kind: 'granted' }, now)).toBe(true);
    expect(
      isPaidPlan(
        { kind: 'subscription', expiresAt: '2027-01-01T00:00:00Z' },
        now,
      ),
    ).toBe(true);
    expect(
      isPaidPlan(
        { kind: 'subscription', expiresAt: '2026-12-01T00:00:00Z' },
        now,
      ),
    ).toBe(false);
  });

  it('ignores a leftover end date on a free plan', () => {
    expect(
      isPaidPlan({ kind: 'free', expiresAt: '2027-01-01T00:00:00Z' }, now),
    ).toBe(false);
  });
});

describe('levels in IDs', () => {
  it('reads the level from passage, listening, and translate IDs', () => {
    expect(exerciseLevel('p3-0001')).toBe(3);
    expect(exerciseLevel('l1-12')).toBe(1);
    expect(exerciseLevel('t2-0004')).toBe(2);
    expect(exerciseLevel('hsk30-00001')).toBeNull();
    expect(exerciseLevel('g3-001')).toBeNull();
  });

  it('reads it from audio keys of exercises, not of words', () => {
    expect(audioKeyLevel('passage:p3-0001:title')).toBe(3);
    expect(audioKeyLevel('passage:p4-0002:q:q1')).toBe(4);
    expect(audioKeyLevel('listening:l5-0003:q:q2')).toBe(5);
    expect(audioKeyLevel('word:hsk30-00001')).toBeNull();
  });
});

describe('locking', () => {
  const free = { paid: false, enforced: true };

  it('locks levels above 2 for free accounts only', () => {
    expect(exerciseLocked(free, 'p2-0001')).toBe(false);
    expect(exerciseLocked(free, 'p3-0001')).toBe(true);
    expect(exerciseLocked({ paid: true, enforced: true }, 'p3-0001')).toBe(
      false,
    );
  });

  it('locks nothing while plans are not enforced, or when the plan is unknown', () => {
    expect(exerciseLocked({ paid: false, enforced: false }, 'p5-0001')).toBe(
      false,
    );
    expect(levelLocked(undefined, 5)).toBe(false);
  });

  it('never locks what has no level', () => {
    expect(levelLocked(free, null)).toBe(false);
  });
});
