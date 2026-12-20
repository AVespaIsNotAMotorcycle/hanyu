import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser, HskLevel } from '@hanyu/shared';
import { loadExercises } from './exercises';

const listening = (id: string, level: number) => ({
  _id: id,
  level,
  questionCount: 1,
  progress: { answered: 0, correct: 0 },
});

/** Answers each exercise list; the grading limits are the given ones. */
function serve(limits: object) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = url.includes('/listening')
        ? {
            exercises: [
              listening('l1-0001', 1),
              listening('l2-0001', 2),
              listening('l3-0001', 3),
            ],
          }
        : url.includes('/translations/limits')
          ? limits
          : { passages: [], exercises: [] };
      return new Response(JSON.stringify(body));
    }),
  );
}

const plan = (paid: boolean, enforced = true): AuthUser['plan'] => ({
  kind: paid ? 'lifetime' : 'free',
  expiresAt: null,
  paid,
  enforced,
});
const levels: HskLevel[] = [1, 2, 3];
const open = { used: 0, dailyLimit: 20, unavailable: null };

afterEach(() => vi.unstubAllGlobals());

describe('loadExercises', () => {
  it('leaves out levels the free plan does not include', async () => {
    serve(open);

    const { exercises } = await loadExercises(levels, new Map(), plan(false));

    expect(exercises.map((e) => e.id)).toEqual(['l1-0001', 'l2-0001']);
  });

  it('keeps every level for a paid plan, and while plans are not enforced', async () => {
    serve(open);

    const paid = await loadExercises(levels, new Map(), plan(true));
    const unenforced = await loadExercises(
      levels,
      new Map(),
      plan(false, false),
    );

    expect(paid.exercises).toHaveLength(3);
    expect(unenforced.exercises).toHaveLength(3);
  });

  it('closes reading and translating when a daily limit is reached', async () => {
    serve({ used: 20, dailyLimit: 20, unavailable: 'Try again later.' });

    const { unavailable } = await loadExercises(levels, new Map(), plan(true));

    expect(unavailable).toEqual(['reading', 'translate']);
  });

  it('closes only translating when the AI allowance is used up, so reading goes on', async () => {
    serve({
      used: 0,
      dailyLimit: 20,
      unavailable: 'Used up.',
      allowanceBlocked: true,
    });

    const { unavailable } = await loadExercises(levels, new Map(), plan(true));

    expect(unavailable).toEqual(['translate']);
  });
});
