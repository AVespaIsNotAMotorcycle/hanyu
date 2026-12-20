import { useEffect, useState } from 'react';
import {
  HSK_LEVEL_LABELS,
  HSK_LEVELS,
  MAX_CONVERSATION_TURNS,
  type AuthUser,
  type ConversationLimits,
  type ConversationListResponse,
  type ConversationResponse,
  type ConversationScenarioSummary,
  type ConversationScenariosResponse,
  type ConversationSummary,
  type HskLevel,
} from '@hanyu/shared';
import { getJson, postJson } from './api';
import { Conversation } from './Conversation';
import { navigate, navigateUp } from './route';

/** Conversations with the AI partner: pick a scenario, or the one being had. */
export function Converse({
  user,
  onUserChange,
  conversation,
}: {
  user: AuthUser;
  onUserChange: (user: AuthUser) => void;
  /** The conversation being had, from the URL. */
  conversation: string | null;
}) {
  const [scenarios, setScenarios] = useState<
    ConversationScenarioSummary[] | null
  >(null);
  const [history, setHistory] = useState<ConversationSummary[] | null>(null);
  const [limits, setLimits] = useState<ConversationLimits | null>(null);
  const [level, setLevel] = useState<HskLevel>(user.settings.levels[0] ?? 1);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);

  // Reloaded on returning from a conversation, for its message count.
  useEffect(() => {
    if (conversation) return;
    Promise.all([
      getJson<ConversationScenariosResponse>('/conversations/scenarios'),
      getJson<ConversationListResponse>('/conversations'),
      getJson<ConversationLimits>('/conversations/limits'),
    ])
      .then(([s, h, l]) => {
        setScenarios(s.scenarios);
        setHistory(h.conversations);
        setLimits(l);
        setError(null);
      })
      .catch((err: unknown) => setError(String(err)));
  }, [conversation]);

  async function start(scenarioId: string) {
    setStarting(scenarioId);
    setError(null);
    try {
      const { conversation: started } = await postJson<ConversationResponse>(
        '/conversations',
        { scenarioId },
      );
      navigate({ name: 'converse', conversation: started._id });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(null);
    }
  }

  if (conversation) {
    return (
      <Conversation
        key={conversation}
        id={conversation}
        user={user}
        onUserChange={onUserChange}
        onBack={() => navigateUp({ name: 'converse' })}
        onDeleted={() => navigateUp({ name: 'converse' })}
      />
    );
  }
  if (!scenarios || !history) {
    return error ? (
      <p className="error">Couldn’t load conversations: {error}</p>
    ) : (
      <p className="status">Loading conversations…</p>
    );
  }

  const list = scenarios.filter((s) => s.level === level);
  const unfinished = history.filter((c) => c.status === 'active').slice(0, 5);
  const finished = history.filter((c) => c.status === 'finished').slice(0, 5);
  return (
    <section className="reading converse">
      <p className="hint">
        Chat in Chinese with a partner who uses the words you’ve learned. Write
        whatever you like; mistakes are pointed out as you go.
      </p>
      {limits?.unavailable && <p className="notice">{limits.unavailable}</p>}
      {error && <p className="error">{error}</p>}

      {unfinished.length > 0 && (
        <>
          <h2>Continue</h2>
          <ul className="passage-list">
            {unfinished.map((c) => (
              <li key={c._id}>
                <button
                  type="button"
                  onClick={() =>
                    navigate({ name: 'converse', conversation: c._id })
                  }
                >
                  <span className="title">{c.title}</span>
                  <span className="hint">
                    {c.turns} of {MAX_CONVERSATION_TURNS} messages ·{' '}
                    {new Date(c.updatedAt).toLocaleDateString()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {finished.length > 0 && (
        <>
          <h2>Finished</h2>
          <ul className="passage-list">
            {finished.map((c) => (
              <li key={c._id}>
                <button
                  type="button"
                  onClick={() =>
                    navigate({ name: 'converse', conversation: c._id })
                  }
                >
                  <span className="title">{c.title}</span>
                  <span className="hint">
                    {c.turns} messages ·{' '}
                    {new Date(c.updatedAt).toLocaleDateString()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>
        <label>
          New conversation, level{' '}
          <select
            value={level}
            onChange={(event) =>
              setLevel(Number(event.target.value) as HskLevel)
            }
          >
            {HSK_LEVELS.map((l) => (
              <option key={l} value={l}>
                HSK {HSK_LEVEL_LABELS[l]}
              </option>
            ))}
          </select>
        </label>
      </h2>
      {list.length === 0 ? (
        <p className="hint">No conversations at this level yet.</p>
      ) : (
        <ul className="passage-list">
          {list.map((scenario) => (
            <li key={scenario._id}>
              <button
                type="button"
                disabled={starting !== null}
                onClick={() => void start(scenario._id)}
              >
                <span className="title">{scenario.title}</span>
                <span className="hint">{scenario.theme}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
