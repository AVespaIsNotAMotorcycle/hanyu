import { useState } from 'react';
import {
  type AuthResponse,
  type AuthUser,
  type ConversationReport,
  type ConversationResponse,
  type GrammarOutcome,
  type WordRef,
} from '@hanyu/shared';
import { postJson } from './api';
import { navigate } from './route';

const OUTCOME_LABELS: Record<GrammarOutcome, string> = {
  'used-well': 'Used well',
  'used-with-errors': 'Used, with mistakes',
  'not-attempted': 'Not tried',
};

/** A word with its meaning, and a button that puts it among the next new cards. */
function WordItem({
  word,
  reason,
  added,
  busy,
  onAdd,
}: {
  word: WordRef;
  reason?: string;
  added: boolean;
  busy: boolean;
  onAdd: () => void;
}) {
  return (
    <li className="report-word">
      <span>
        <span lang="zh-Hans" className="hanzi">
          {word.simplified}
        </span>{' '}
        <span className="hint">
          {word.pinyin} · {word.gloss}
        </span>
        {reason && <span className="why">{reason}</span>}
      </span>
      {added ? (
        <span className="hint">Added</span>
      ) : (
        <button type="button" disabled={busy} onClick={onAdd}>
          Add to SRS
        </button>
      )}
    </li>
  );
}

/** The lesson after a finished conversation. */
export function Report({
  report,
  user,
  onUserChange,
}: {
  report: ConversationReport;
  user: AuthUser;
  onUserChange: (user: AuthUser) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const waiting = new Set(user.settings.addedWords ?? []);
  const { stats } = report;
  // Words they used are listed apart from the recommended ones.
  const recommended = new Set(report.recommendedWords.map((w) => w.wordId));
  const used = stats.usedUnstarted.filter((w) => !recommended.has(w.wordId));

  async function add(words: readonly WordRef[]) {
    setBusy(true);
    setError(null);
    try {
      // One word at a time: the server adds a single word per request.
      for (const word of words) {
        if (waiting.has(word.wordId)) continue;
        const { user: next } = await postJson<AuthResponse>(
          '/settings/added-words',
          { wordId: word.wordId },
        );
        waiting.add(word.wordId);
        onUserChange(next);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function startNext(scenarioId: string) {
    setStarting(true);
    setError(null);
    try {
      const { conversation } = await postJson<ConversationResponse>(
        '/conversations',
        { scenarioId },
      );
      navigate({ name: 'converse', conversation: conversation._id });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStarting(false);
    }
  }

  const addable = [...report.recommendedWords, ...used].filter(
    (w) => !waiting.has(w.wordId),
  );
  return (
    <section className="report" aria-label="Lesson report">
      <h2>Your lesson</h2>
      <p>{report.summary}</p>
      {report.strengths.length > 0 && (
        <>
          <h3>Went well</h3>
          <ul>
            {report.strengths.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </>
      )}
      {report.focus && (
        <p>
          <strong>Work on:</strong> {report.focus}
        </p>
      )}

      <dl className="report-stats">
        <div>
          <dt>Messages</dt>
          <dd>{stats.learnerMessages}</dd>
        </div>
        <div>
          <dt>Characters</dt>
          <dd>{stats.learnerCharacters}</dd>
        </div>
        <div>
          <dt>Words of your own</dt>
          <dd>
            {stats.ownWords} of {stats.distinctWords}
          </dd>
        </div>
        <div>
          <dt>Mistakes</dt>
          <dd>{stats.mistakes.total}</dd>
        </div>
      </dl>
      {stats.uncheckedMessages > 0 && (
        <p className="hint">
          {stats.uncheckedMessages === 1
            ? '1 message wasn’t'
            : `${stats.uncheckedMessages} messages weren’t`}{' '}
          checked, so the mistake count may be low.
        </p>
      )}

      {report.grammarTargets.length > 0 && (
        <>
          <h3>Grammar in this conversation</h3>
          <ul className="report-list">
            {report.grammarTargets.map((t) => (
              <li key={t.grammarPoint} className={t.outcome}>
                <span>
                  <strong>{t.title}</strong>
                  <span className="outcome">{OUTCOME_LABELS[t.outcome]}</span>
                </span>
                {t.evidence && (
                  <span lang="zh-Hans" className="quote">
                    {t.evidence}
                  </span>
                )}
                {t.note && <span className="why">{t.note}</span>}
              </li>
            ))}
          </ul>
        </>
      )}

      {report.errorPatterns.length > 0 && (
        <>
          <h3>Worth a closer look</h3>
          <ul className="report-list">
            {report.errorPatterns.map((p, i) => (
              <li key={i}>
                <strong>{p.title}</strong>
                <span className="why">{p.explanation}</span>
                {p.examples.map((example) => (
                  <span key={example} lang="zh-Hans" className="quote">
                    {example}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </>
      )}

      {report.recommendedWords.length > 0 && (
        <>
          <h3>Words to learn</h3>
          <ul className="report-list">
            {report.recommendedWords.map((w) => (
              <WordItem
                key={w.wordId}
                word={w}
                reason={w.reason}
                added={waiting.has(w.wordId)}
                busy={busy}
                onAdd={() => void add([w])}
              />
            ))}
          </ul>
        </>
      )}
      {used.length > 0 && (
        <>
          <h3>Words you used that you haven’t studied</h3>
          <ul className="report-list">
            {used.map((w) => (
              <WordItem
                key={w.wordId}
                word={w}
                added={waiting.has(w.wordId)}
                busy={busy}
                onAdd={() => void add([w])}
              />
            ))}
          </ul>
        </>
      )}
      {addable.length > 1 && (
        <p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void add(addable)}
          >
            Add all {addable.length} to SRS
          </button>
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {report.nextScenario && (
        <>
          <h3>Next</h3>
          <p>
            <button
              type="button"
              className="primary"
              disabled={starting}
              onClick={() => void startNext(report.nextScenario!.scenarioId)}
            >
              {report.nextScenario.title}
            </button>
          </p>
          <p className="hint">{report.nextScenario.reason}</p>
        </>
      )}
    </section>
  );
}
