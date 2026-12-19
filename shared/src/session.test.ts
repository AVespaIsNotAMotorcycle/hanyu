import { describe, expect, it } from 'vitest';
import type { WordNote } from './content.js';
import type { QueueItem } from './queue.js';
import {
  buildSession,
  FOCUS_EXERCISES,
  MAX_SESSION_EXERCISES,
  type ExerciseCandidate,
  type ExerciseType,
  type SessionItem,
} from './session.js';

const card = (n: number): QueueItem => ({
  key: `word:w${n}:pinyin`,
  kind: 'pinyin',
  schedule: null,
  leech: false,
  word: { _id: `w${n}` } as WordNote,
  character: null,
});
const cards = (n: number) => Array.from({ length: n }, (_, i) => card(i));

const exercise = (
  type: ExerciseType,
  n: number,
  extra: Partial<ExerciseCandidate> = {},
): ExerciseCandidate => ({
  type,
  id: `${type[0]}1-${n}`,
  level: 1,
  known: null,
  completed: false,
  ...extra,
});

const all = [
  exercise('reading', 1),
  exercise('reading', 2),
  exercise('listening', 1),
  exercise('listening', 2),
  exercise('translate', 1),
  exercise('translate', 2),
];

const shape = (items: SessionItem[]) =>
  items.map((i) => (i.kind === 'card' ? 'c' : i.exercise.type[0]!)).join('');
const todo = (...done: ExerciseType[]) =>
  (['reading', 'listening', 'translate'] as const).map((id) => ({
    id,
    done: done.includes(id),
  }));

describe('buildSession', () => {
  it('works an exercise in after every block of cards', () => {
    const session = buildSession({
      cards: cards(10),
      exercises: all,
      checklist: todo('reading', 'listening', 'translate'),
    });
    // Two blocks of five, so two exercises, alternating types.
    expect(shape(session)).toBe('cccccrcccccl');
  });

  it('puts the types missing today first', () => {
    const session = buildSession({
      cards: cards(5),
      exercises: all,
      checklist: todo('reading'),
    });
    // Listening and translate are missing, so they get slots despite few cards.
    expect(shape(session)).toBe('cccccl' + 't');
  });

  it('is just the missing exercises when no cards are due', () => {
    expect(
      buildSession({ cards: [], exercises: all, checklist: todo('listening') }),
    ).toHaveLength(2);
    expect(
      buildSession({
        cards: [],
        exercises: all,
        checklist: todo('reading', 'listening', 'translate'),
      }),
    ).toEqual([]);
  });

  it('opens with the lead type', () => {
    const session = buildSession({
      cards: cards(6),
      exercises: all,
      checklist: todo(),
      lead: 'translate',
    });
    expect(shape(session)[0]).toBe('t');
    expect(session[0]).toMatchObject({
      kind: 'exercise',
      exercise: { type: 'translate' },
    });
  });

  it('skips unavailable types', () => {
    const session = buildSession({
      cards: cards(10),
      exercises: all,
      checklist: todo(),
      unavailable: ['translate'],
    });
    expect(shape(session)).not.toContain('t');
    expect(shape(session)).toContain('r');
  });

  it('prefers the best known vocabulary', () => {
    const session = buildSession({
      cards: cards(5),
      exercises: [
        exercise('reading', 1, { known: 0.2 }),
        exercise('reading', 2, { known: 0.9 }),
        exercise('reading', 3, { known: 1, completed: true }),
      ],
      checklist: todo('listening', 'translate'),
    });
    expect(session.at(-1)).toMatchObject({ exercise: { id: 'r1-2' } });
  });

  it('never includes a finished exercise', () => {
    const finished = [
      exercise('reading', 1, { completed: true }),
      exercise('listening', 1, { completed: true }),
    ];
    expect(
      buildSession({ cards: [], exercises: finished, checklist: todo() }),
    ).toEqual([]);
    const session = buildSession({
      cards: cards(5),
      exercises: [...finished, exercise('reading', 2)],
      checklist: todo(),
    });
    expect(
      session.flatMap((i) => (i.kind === 'exercise' ? [i.exercise.id] : [])),
    ).toEqual(['r1-2']);
  });

  it('caps the exercises in a long session', () => {
    const many = Array.from({ length: 20 }, (_, i) => exercise('reading', i));
    const session = buildSession({ cards: cards(100), exercises: many });
    expect(session.filter((i) => i.kind === 'exercise')).toHaveLength(
      MAX_SESSION_EXERCISES,
    );
  });

  it('can focus on cards or on one type', () => {
    expect(
      shape(buildSession({ cards: cards(10), exercises: all, focus: 'cards' })),
    ).toBe('cccccccccc');
    const listening = buildSession({
      cards: cards(10),
      exercises: all,
      focus: 'listening',
    });
    expect(shape(listening)).toBe('ll');
    expect(listening.length).toBeLessThanOrEqual(FOCUS_EXERCISES);
  });

  it('mixes in nothing when exercises are off', () => {
    expect(
      shape(
        buildSession({ cards: cards(10), exercises: all, exerciseEvery: 0 }),
      ),
    ).toBe('cccccccccc');
  });

  it('gives each item a distinct key', () => {
    const keys = buildSession({
      cards: cards(10),
      exercises: all,
      checklist: todo(),
    }).map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
