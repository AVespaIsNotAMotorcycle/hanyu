import { useEffect, useState } from 'react';
import {
  byStrokeCount,
  learnedComponents,
  startedCharacters,
  type AuthUser,
  type CharacterStrokes,
  type HandwritingResult,
  type LearnedComponent,
} from '@hanyu/shared';
import { gloss, Part, PartsCredit } from './CharacterBreakdown';
import { drawingVerdict, HandwritingQuiz } from './HandwritingQuiz';
import { loadCharacters, loadComponents } from './local/content';
import { useLocalData, useStudyData } from './local/LocalData';
import { navigate, navigateUp } from './route';

type Component = LearnedComponent & CharacterStrokes;

const strokeLabel = (count: number) =>
  `${count} ${count === 1 ? 'stroke' : 'strokes'}`;

/**
 * The components in the characters of started words, fewest strokes first, to
 * look through and practice writing. Nothing here is scheduled or recorded.
 */
export function ComponentLibrary({
  user,
  component: open,
}: {
  user: AuthUser;
  /** The one being practiced, from the URL. */
  component: string | null;
}) {
  const { store } = useLocalData();
  const { data, error: cardsError } = useStudyData(user.settings);
  const [components, setComponents] = useState<Component[] | null>(null);
  /** Some characters or strokes couldn't be downloaded. */
  const [incomplete, setIncomplete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    let cancelled = false;
    (async () => {
      const ids = [...startedCharacters(data.summaries, data.words)];
      const characters = await loadCharacters(store, ids);
      const started = ids.flatMap((id) => characters.get(id) ?? []);
      const learned = learnedComponents(started);
      const strokes = await loadComponents(store, learned.keys());
      const known = [...learned.values()].flatMap((c) => {
        const drawing = strokes.get(c.char);
        return drawing ? [{ ...c, ...drawing }] : [];
      });
      if (cancelled) return;
      setComponents(byStrokeCount(known));
      setIncomplete(
        known.length < learned.size ||
          started.length < ids.length ||
          started.some((c) => !c.components),
      );
      setError(null);
    })().catch((err: unknown) => {
      if (!cancelled)
        setError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      cancelled = true;
    };
  }, [data, store]);

  const problem = error ?? cardsError;
  if (problem) {
    return <p className="error">Couldn’t load components: {problem}</p>;
  }
  if (!components) return <p className="status">Loading components…</p>;

  if (open) {
    const index = components.findIndex((c) => c.char === open);
    return (
      <section className="reading">
        <p className="session-bar">
          <button
            type="button"
            className="link"
            onClick={() => navigateUp({ name: 'components' })}
          >
            ← Components
          </button>
          {index >= 0 && (
            <span>
              {index + 1} of {components.length}
            </span>
          )}
        </p>
        {index < 0 ? (
          <p className="hint">
            That component isn’t in a character you’ve learned yet.
          </p>
        ) : (
          <ComponentPractice
            key={open}
            component={components[index]!}
            previous={components[index - 1]?.char}
            next={components[index + 1]?.char}
          />
        )}
      </section>
    );
  }

  const counts = [...new Set(components.map((c) => c.strokes.length))];
  return (
    <section className="reading">
      <p className="session-bar">
        <button
          type="button"
          className="link"
          onClick={() => navigateUp({ name: 'practice' })}
        >
          ← Practice
        </button>
      </p>
      <h2>Character components</h2>
      {incomplete && (
        <p className="hint">
          Some components aren’t on this device yet. Try again online.
        </p>
      )}
      {components.length > 0 ? (
        <p className="hint">
          {components.length} from the characters you’ve learned. Pick any to
          practice writing it; it won’t affect your reviews.
        </p>
      ) : (
        !incomplete && (
          <p className="hint">
            Nothing here yet. Components appear once you’ve learned words with
            characters that use them.
          </p>
        )
      )}
      {counts.map((count) => (
        <div key={count}>
          <h3>{strokeLabel(count)}</h3>
          <ul className="component-grid">
            {components
              .filter((c) => c.strokes.length === count)
              .map((c) => (
                <li key={c.char}>
                  <button
                    type="button"
                    onClick={() =>
                      navigate({ name: 'components', component: c.char })
                    }
                  >
                    <span lang="zh-Hans">{c.char}</span>
                    <span className="hint">{gloss(c.definition)}</span>
                  </button>
                </li>
              ))}
          </ul>
        </div>
      ))}
      {components.length > 0 && <PartsCredit />}
    </section>
  );
}

/** Write one component from its meaning, then see what it's made of and in. */
function ComponentPractice({
  component,
  previous,
  next,
}: {
  component: Component;
  previous?: string;
  next?: string;
}) {
  const { char, pinyin, definition, strokes, characters } = component;
  const [result, setResult] = useState<HandwritingResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Sideways, so the back link still leads to the list.
  const go = (to: string) =>
    navigate({ name: 'components', component: to }, { replace: true });
  // Without a name or a meaning, only its characters can say which one it is.
  const nameless = !pinyin && !definition;
  const others = characters.filter((c) => c !== char);

  return (
    <div className="card">
      {pinyin && <p lang="zh-Latn-pinyin">{pinyin}</p>}
      {definition && <p>{definition}</p>}
      {nameless && (
        <p>
          A part of <span lang="zh-Hans">{others.slice(0, 3).join('、')}</span>
        </p>
      )}
      <p className="hint">{strokeLabel(strokes.length)}</p>
      <HandwritingQuiz key={attempt} character={component} onDone={setResult} />
      {result && <p role="status">{drawingVerdict(result)}</p>}
      {/* Closed until it's drawn, but there for anyone who'd rather look. */}
      <details key={`shape-${attempt}`} className="breakdown" open={!!result}>
        <summary>Shape and characters</summary>
        <section>
          <ul>
            <Part part={component} />
          </ul>
          <p>
            Found in <span lang="zh-Hans">{others.join('、')}</span>
          </p>
          <PartsCredit />
        </section>
      </details>
      <div className="component-actions">
        <button
          type="button"
          disabled={!previous}
          onClick={() => previous && go(previous)}
        >
          Previous
        </button>
        {result && (
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setAttempt(attempt + 1);
            }}
          >
            Again
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={!next}
          onClick={() => next && go(next)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
