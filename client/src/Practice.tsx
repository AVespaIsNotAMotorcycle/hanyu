import { useState } from 'react';
import {
  addDays,
  buildQueue,
  dailyChecklist,
  parseCardKey,
  studyDayStart,
  type AuthUser,
  type ChecklistId,
  type ChecklistItem,
  type ExerciseType,
  type StudyMode,
} from '@hanyu/shared';
import { timeZone } from './api';
import type { Activity } from './local/activity';
import { useStudyData } from './local/LocalData';

const LABELS: Record<ChecklistId, string> = {
  review: 'Review',
  new: 'New words',
  reading: 'Reading exercise',
  listening: 'Listening exercise',
  translate: 'Translation into Chinese',
};

function detail({ id, done, count, goal }: ChecklistItem): string {
  if (id === 'reading') {
    return done
      ? 'Passage finished'
      : 'Answer the questions and translate a passage';
  }
  if (id === 'listening') {
    return done ? 'Exercise finished' : 'Answer every question in an exercise';
  }
  if (id === 'translate') {
    return done ? 'Translation graded' : 'Write a short paragraph in Chinese';
  }
  if (id === 'review') {
    if (goal === 0) return 'Nothing due';
    return done ? `${count} reviewed` : `${goal - count} due`;
  }
  if (goal === 0) return 'None left today';
  return done ? `${count} learned` : `${goal - count} to learn`;
}

const MODE_HINTS: Record<StudyMode, string> = {
  regular:
    'New cards first, then reviews, with reading, listening, and translation mixed in.',
  review: 'Only the cards that are due, with exercises mixed in.',
  new: 'Only today’s new cards, with exercises mixed in.',
  flagged: 'Only the cards you keep missing, with no exercises.',
};

/** The library pages, for picking an exercise yourself. */
const LIBRARY: readonly {
  name: 'read' | 'listen' | 'translate';
  label: string;
  detail: string;
}[] = [
  { name: 'read', label: 'Reading passages', detail: 'Pick a passage' },
  { name: 'listen', label: 'Listening exercises', detail: 'Pick an exercise' },
  {
    name: 'translate',
    label: 'Translation exercises',
    detail: 'English into Chinese',
  },
];

/**
 * Where practice starts: one session that mixes cards and exercises (new
 * cards first), today's checklist with each item leading to its work, and
 * the library for choosing an exercise by hand.
 */
export function Practice({
  user,
  activity,
  onStudy,
  onOpen,
}: {
  user: AuthUser;
  activity: Activity | null;
  /** Starts a session; `lead` is an exercise type to open with. */
  onStudy: (mode: StudyMode, lead?: ExerciseType) => void;
  onOpen: (page: 'read' | 'listen' | 'translate') => void;
}) {
  const { data, error } = useStudyData(user.settings);
  const [mode, setMode] = useState<StudyMode>('regular');
  if (error) return <p className="error">{error}</p>;
  if (!data || !activity) return <p className="status">Loading today…</p>;

  const now = new Date();
  const queue = buildQueue({
    ...data,
    settings: user.settings,
    now,
    dayStart: studyDayStart(now, timeZone),
  });
  const items = dailyChecklist(
    activity.days.find((d) => d.day === activity.today),
    queue,
  );
  const flagged = [...data.summaries.values()].filter(
    (s) =>
      s.leech &&
      (parseCardKey(s.key)?.kind !== 'handwriting' ||
        user.settings.handwriting.enabled),
  ).length;

  const open: Record<ChecklistId, (() => void) | null> = {
    // Review and new words are part of "Start practice"; the mode menu
    // picks one of them alone.
    review: null,
    new: null,
    reading: () => onStudy('regular', 'reading'),
    listening: () => onStudy('regular', 'listening'),
    translate: () => onStudy('regular', 'translate'),
  };
  const done = items.filter((item) => item.done).length;
  const active = new Set(activity.days.map((d) => d.day));
  const week = Array.from({ length: 7 }, (_, i) =>
    addDays(activity.today, i - 6),
  );
  const { current, activeToday } = activity.streaks;

  return (
    <section className="today">
      <header className="today-head">
        <h2>
          {new Date().toLocaleDateString(undefined, {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
          })}
        </h2>
        <p className="hint">
          {done === items.length
            ? 'Everything’s done. See you tomorrow!'
            : `${done} of ${items.length} done`}
        </p>
        <progress value={done} max={items.length} aria-label="Today’s goals" />
        <div className="start-practice">
          <select
            aria-label="What to practice"
            value={mode}
            onChange={(event) => setMode(event.target.value as StudyMode)}
          >
            <option value="regular">Everything</option>
            <option value="review" disabled={queue.dueCount === 0}>
              Reviews · {queue.dueCount}
            </option>
            {/* Handwriting cards for today's words are new cards too. */}
            <option value="new" disabled={queue.newCount === 0}>
              New cards · {queue.newCount}
            </option>
            <option value="flagged" disabled={flagged === 0}>
              Flagged cards · {flagged}
            </option>
          </select>
          <button
            type="button"
            className="primary"
            onClick={() => onStudy(mode)}
          >
            Start practice
          </button>
        </div>
        <p className="hint">{MODE_HINTS[mode]}</p>
      </header>
      <div className="streak-card">
        <p>
          <strong>
            {current} {current === 1 ? 'day' : 'days'}
          </strong>{' '}
          <span className="hint">
            {current === 0
              ? 'Study today to start a streak'
              : activeToday
                ? 'streak'
                : 'streak: study today to keep it'}
          </span>
        </p>
        <ol className="week" aria-label="Last seven days">
          {week.map((day) => {
            const date = new Date(`${day}T12:00:00Z`);
            const weekday = date.toLocaleDateString(undefined, {
              weekday: 'narrow',
              timeZone: 'UTC',
            });
            const name = date.toLocaleDateString(undefined, {
              weekday: 'long',
              timeZone: 'UTC',
            });
            return (
              <li
                key={day}
                className={[
                  active.has(day) ? 'active' : '',
                  day === activity.today ? 'now' : '',
                ].join(' ')}
              >
                <span aria-hidden="true">{weekday}</span>
                <span className="dot" aria-hidden="true">
                  {active.has(day) ? '✓' : ''}
                </span>
                <span className="visually-hidden">
                  {name}: {active.has(day) ? 'studied' : 'not studied'}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      <ul className="checklist">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className={item.done ? 'done' : undefined}
              onClick={open[item.id] ?? undefined}
              disabled={!open[item.id]}
            >
              <span className="check" aria-hidden="true">
                {item.done ? '✓' : ''}
              </span>
              <span className="label">
                {LABELS[item.id]}
                <span className="visually-hidden">
                  {item.done ? ' (done)' : ''}
                </span>
                <span className="detail">{detail(item)}</span>
              </span>
              <span className="chevron" aria-hidden="true">
                {open[item.id] ? '›' : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <h3>Library</h3>
      <ul className="checklist library">
        {LIBRARY.map(({ name, label, detail }) => (
          <li key={name}>
            <button type="button" onClick={() => onOpen(name)}>
              <span className="label">
                {label}
                <span className="detail">{detail}</span>
              </span>
              <span className="chevron" aria-hidden="true">
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
