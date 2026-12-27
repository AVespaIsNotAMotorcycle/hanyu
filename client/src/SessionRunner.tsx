import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  audioKeys,
  applyReview,
  buildQueue,
  buildSession,
  dailyChecklist,
  displayPinyin,
  gradePinyin,
  LEARN_AHEAD_MS,
  MAX_ANSWER_LENGTH,
  newCardSchedule,
  RATING_LABELS,
  ratingForHandwriting,
  ratingForPinyin,
  describeHandwriting,
  studyDayStart,
  type AuthUser,
  type CardSchedule,
  type HandwritingResult,
  type PinyinGrade,
  type QueueItem,
  type Rating,
  type SessionInput,
  type SessionItem,
  type StudyMode,
} from '@hanyu/shared';
import { timeZone } from './api';
import { CharacterBreakdown } from './CharacterBreakdown';
import { deviceId } from './device';
import { ExerciseItem } from './ExerciseItem';
import { formatInterval } from './format';
import { HandwritingPrompt, HandwritingQuiz } from './HandwritingQuiz';
import type { Activity } from './local/activity';
import { loadExercises } from './local/exercises';
import { useLocalData, useStudyData } from './local/LocalData';
import { PinyinInput } from './PinyinInput';
import { SpeakButton } from './Speak';

/** How long a session waits for the learner's history before starting without it. */
const ACTIVITY_WAIT_MS = 3000;

interface Answered {
  rating: Rating;
  next: CardSchedule;
  /** Pinyin cards. */
  grade?: PinyinGrade;
  /** Handwriting cards. */
  handwriting?: HandwritingResult;
}

const VERDICTS: Record<PinyinGrade['verdict'], string> = {
  correct: 'Correct',
  tone: 'Tone error',
  wrong: 'Wrong syllable',
};

/**
 * Works through a session: SRS cards with reading, listening, and translate
 * exercises worked in among them (`buildSession`), built on this device from
 * its logs and the exercise lists. (Re)learning cards come back within the
 * session once their step is due, or early if nothing else is left. Reviews
 * are written to IndexedDB first, so they survive going offline or closing
 * the tab, then synced.
 */
export function SessionRunner({
  user,
  mode,
  activity,
  focus,
  lead,
  onUserChange,
  onExit,
}: {
  user: AuthUser;
  mode: StudyMode;
  /** The learner's history, for which exercise types today still lacks. */
  activity: Activity | null;
  focus?: SessionInput['focus'];
  lead?: SessionInput['lead'];
  onUserChange: (user: AuthUser) => void;
  onExit: () => void;
}) {
  const { store, recorded } = useLocalData();
  const { data, error: loadError } = useStudyData(user.settings);
  const [queue, setQueue] = useState<SessionItem[] | null>(null);
  // Cards in a learning step, waiting to come back this session.
  const [waiting, setWaiting] = useState<QueueItem[]>([]);
  const [current, setCurrent] = useState<SessionItem | null>(null);
  const [answer, setAnswer] = useState('');
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [exerciseDone, setExerciseDone] = useState(false);
  const [partsOpen, setPartsOpen] = useState(false);
  const [done, setDone] = useState(0);
  // Bumped each time a card is shown, so inputs reset between cards (and
  // not when an answer is recorded).
  const [turn, setTurn] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const shownAt = useRef(Date.now());
  const started = useRef(false);
  // Don't wait for the history forever: without it, the session just doesn't
  // know which exercise types today still lacks.
  const [gaveUpOnActivity, setGaveUpOnActivity] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setGaveUpOnActivity(true), ACTIVITY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);

  // Build the session once, from the first snapshot; it then runs on its own
  // state, so syncs mid-session don't reshuffle it.
  useEffect(() => {
    // The history loads from this device first, so waiting for it is short.
    if (!data || (!activity && !gaveUpOnActivity) || started.current) return;
    started.current = true;
    (async () => {
      const now = new Date();
      const input = {
        ...data,
        settings: user.settings,
        now,
        dayStart: studyDayStart(now, timeZone),
      };
      const queue = buildQueue({ ...input, mode });
      // Flagged cards are a drill, so no exercises.
      const cardsOnly = focus === 'cards' || mode === 'flagged';
      const { exercises, unavailable } = cardsOnly
        ? { exercises: [], unavailable: [] }
        : await loadExercises(user.settings.levels, data.summaries, user.plan);
      const items = buildSession({
        cards: queue.cards,
        exercises,
        unavailable,
        // What today still lacks, whatever the mode.
        checklist: activity
          ? dailyChecklist(
              activity.days.find((d) => d.day === activity.today),
              mode === 'regular' ? queue : buildQueue(input),
            )
          : undefined,
        focus: cardsOnly ? 'cards' : focus,
        lead,
      });
      setCurrent(items[0] ?? null);
      setQueue(items.slice(1));
      shownAt.current = Date.now();
    })().catch((err: unknown) => {
      started.current = false;
      setError(String(err));
    });
  }, [data, user.settings, mode, activity, gaveUpOnActivity, focus, lead]);

  /** Learning cards that are due first, then the queue, then learning cards early. */
  function advance(nextWaiting: QueueItem[]) {
    const now = Date.now();
    const byDue = [...nextWaiting].sort(
      (a, b) => a.schedule!.due.getTime() - b.schedule!.due.getTime(),
    );
    const ready = byDue[0] && byDue[0].schedule!.due.getTime() <= now;
    let next: SessionItem | undefined;
    if (ready || queue!.length === 0) {
      const card = byDue.shift();
      next = card && { kind: 'card', key: card.key, card };
    } else {
      next = queue![0];
      setQueue(queue!.slice(1));
    }
    setWaiting(byDue);
    setCurrent(next ?? null);
    setAnswer('');
    setAnswered(null);
    setExerciseDone(false);
    setPartsOpen(false);
    setTurn((n) => n + 1);
    shownAt.current = Date.now();
  }

  const card = current?.kind === 'card' ? current.card : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!card) return;
    if (answered) {
      const next: QueueItem = { ...card, schedule: answered.next };
      const learning =
        next.schedule!.phase === 'learning' ||
        next.schedule!.phase === 'relearning';
      const soon = next.schedule!.due.getTime() - Date.now() <= LEARN_AHEAD_MS;
      // Flagged mode drills each card until it leaves learning.
      advance(learning && soon ? [...waiting, next] : waiting);
      return;
    }
    if (card.kind !== 'pinyin' || !answer.trim()) return;
    const { word } = card;
    const grade = gradePinyin(
      answer,
      [word.citationPinyin, ...word.alternatePinyin],
      word.simplified,
    );
    await record(ratingForPinyin(grade), answer, { grade });
  }

  async function drawn(handwriting: HandwritingResult) {
    await record(
      ratingForHandwriting(handwriting, user.settings.handwriting),
      describeHandwriting(handwriting),
      { handwriting },
    );
  }

  /** Writes the review to this device (it syncs later) and shows feedback. */
  async function record(
    rating: Rating,
    answerText: string,
    detail: Pick<Answered, 'grade' | 'handwriting'>,
  ) {
    if (!card) return;
    const now = new Date();
    const next = applyReview(card.schedule ?? newCardSchedule(now), {
      rating,
      reviewedAt: now,
    });
    try {
      await store.addLog({
        _id: crypto.randomUUID(),
        cardKey: card.key,
        rating,
        reviewedAt: now.toISOString(),
        answer: answerText.slice(0, MAX_ANSWER_LENGTH),
        durationMs: now.getTime() - shownAt.current,
        deviceId,
      });
    } catch (err) {
      setError(`Couldn’t save this review on this device: ${String(err)}`);
      return;
    }
    recorded();
    setAnswered({ rating, next, ...detail });
    setDone((n) => n + 1);
  }

  if (loadError) return <p className="error">{loadError}</p>;
  if (!queue) {
    return error ? (
      <p className="error">{error}</p>
    ) : (
      <p className="status">Loading session…</p>
    );
  }

  const remaining = queue.length + waiting.length + (current ? 1 : 0);
  return (
    <section className="session">
      <p className="session-bar">
        <button type="button" className="link" onClick={onExit}>
          ← Practice
        </button>
        <span>
          {mode === 'flagged' && 'Flagged · '}
          {mode === 'new' && 'New · '}
          {done} done · {remaining} left
        </span>
      </p>
      <progress
        className="session-progress"
        value={done}
        max={Math.max(done + remaining, 1)}
        aria-label="Session progress"
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {current?.kind === 'exercise' ? (
        <div className="session-exercise">
          <ExerciseItem
            key={current.key}
            exercise={current.exercise}
            user={user}
            summaries={data!.summaries}
            onUserChange={onUserChange}
            onComplete={() => {
              setExerciseDone(true);
              setDone((n) => n + 1);
            }}
          />
          <p className="session-skip">
            <button
              type="button"
              className={exerciseDone ? 'primary' : 'link'}
              onClick={() => advance(waiting)}
            >
              {exerciseDone ? 'Continue' : 'Skip'}
            </button>
          </p>
        </div>
      ) : card ? (
        <form className="card" onSubmit={(event) => void submit(event)}>
          <span className="badges">
            {card.schedule === null && <span className="badge">New</span>}
            {card.leech && (
              <span
                className="badge flagged"
                title="You’ve missed this one often"
              >
                Flagged
              </span>
            )}
          </span>
          {card.kind === 'handwriting' ? (
            <>
              <HandwritingPrompt
                word={card.word}
                character={card.character!._id}
                revealed={answered !== null}
              />
              <HandwritingQuiz
                key={`${card.key}-${turn}`}
                character={card.character!}
                showParts={partsOpen}
                onDone={(result) => void drawn(result)}
              />
            </>
          ) : (
            <>
              <p className="card-word" lang="zh-Hans">
                {card.word.simplified}
                {/* After answering, so it doesn't give the reading away. The
                    device voice may misread homographs; recordings don't. */}
                {answered && (
                  <SpeakButton
                    text={card.word.simplified}
                    clip={audioKeys.word(card.word._id)}
                    device={card.word.homograph === null}
                    label={`Listen to ${card.word.simplified}`}
                  />
                )}
              </p>
              <p className="hint">{card.word.definitions[0]}</p>
              <PinyinInput
                key={`${card.key}-${turn}`}
                value={answer}
                onChange={setAnswer}
                readOnly={answered !== null}
                autoFocus
                aria-label="Pinyin"
                placeholder="Type pinyin, e.g. xue2sheng"
              />
            </>
          )}
          {answered && <Feedback answered={answered} />}
          {/* Only after answering: the parts give the character away. */}
          {answered && (
            <CharacterBreakdown
              key={turn}
              defaultOpen={card.kind === 'handwriting'}
              onToggle={setPartsOpen}
              characters={
                card.kind === 'handwriting'
                  ? [card.character!._id]
                  : card.word.characters
              }
            />
          )}
          {(answered || card.kind === 'pinyin') && (
            <button type="submit" autoFocus={answered !== null}>
              {answered ? 'Continue' : 'Check'}
            </button>
          )}
        </form>
      ) : (
        <div className="card session-done">
          <p>
            {done === 0 && mode === 'flagged'
              ? 'No flagged cards right now.'
              : `Done for now. ${done} done.`}
          </p>
          <button type="button" className="primary" onClick={onExit}>
            Back to today
          </button>
        </div>
      )}
    </section>
  );
}

function Feedback({ answered }: { answered: Answered }) {
  return answered.handwriting ? (
    <HandwritingFeedback answered={answered} />
  ) : (
    <PinyinFeedback answered={answered} />
  );
}

function NextReview({ rating, next }: Pick<Answered, 'rating' | 'next'>) {
  return (
    <p className="rating">
      {RATING_LABELS[rating]} · next in{' '}
      {formatInterval(next.due.getTime() - Date.now())}
    </p>
  );
}

function HandwritingFeedback({
  answered: { handwriting, rating, next },
}: {
  answered: Answered;
}) {
  const { misses, orderMisses, hinted, revealed } = handwriting!;
  const verdict = rating === 3 ? 'correct' : rating === 2 ? 'tone' : 'wrong';
  const summary = revealed
    ? 'Shown'
    : misses === 0 && !hinted
      ? 'Clean'
      : [
          misses > 0 &&
            `${misses} ${misses === 1 ? 'miss' : 'misses'}${orderMisses > 0 ? ` (${orderMisses} stroke order)` : ''}`,
          hinted && 'hint used',
        ]
          .filter(Boolean)
          .join(', ');
  return (
    <div className={`feedback ${verdict}`} role="status">
      <strong>{summary}</strong>
      <NextReview rating={rating} next={next} />
    </div>
  );
}

function PinyinFeedback({
  answered: { grade, rating, next },
}: {
  answered: Answered;
}) {
  if (!grade) return null;
  const sandhi = grade.syllables.some((s) => s.sandhi);
  return (
    <div className={`feedback ${grade.verdict}`} role="status">
      <strong>{VERDICTS[grade.verdict]}</strong>{' '}
      <span lang="zh-Latn-pinyin">
        {grade.verdict === 'wrong'
          ? displayPinyin(grade.reading)
          : grade.syllables.map((s, i) => (
              <span key={i} className={s.correct ? undefined : 'miss'}>
                {s.expected}
              </span>
            ))}
      </span>
      <NextReview rating={rating} next={next} />
      {sandhi && (
        <p className="hint">
          That’s the tone-sandhi pronunciation. Type citation tones.
        </p>
      )}
    </div>
  );
}
