import { useState, type FormEvent } from 'react';
import {
  HSK_LEVEL_LABELS,
  MAX_TRANSLATION_LENGTH,
  type EmbedGradingResponse,
  type EmbedTranslateResponse,
  type TranslationGrading,
} from '@hanyu/shared';
import { postJson } from '../api';
import { GradingView, Highlighted } from '../Translation';
import { ChineseInput } from './ChineseInput';
import type { EmbedViewProps } from './EmbedApp';
import { embedApi } from './embedPath';

/** Translate a short English paragraph into Chinese and have it graded. */
export function TranslateEmbed({
  data,
  onOpen,
}: EmbedViewProps<EmbedTranslateResponse>) {
  const { exercise, next } = data;
  const [limits, setLimits] = useState(data.limits);
  const [draft, setDraft] = useState('');
  const [grading, setGrading] = useState<TranslationGrading | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const response = await postJson<EmbedGradingResponse>(
        `${embedApi('translate', exercise._id)}/gradings`,
        { translation: draft },
      );
      setGrading(response.grading);
      setLimits(response.limits);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="translate">
      <p className="session-bar">
        <span>{exercise.topic}</span>
        <span>HSK {HSK_LEVEL_LABELS[exercise.level]}</span>
      </p>
      <div className="exercise">
        <p lang="en" className="source">
          {grading ? (
            <Highlighted
              text={exercise.english}
              spans={grading.result.errors.map((e) => [
                e.sourceStart,
                e.sourceSpan,
              ])}
            />
          ) : (
            exercise.english
          )}
        </p>
        {grading ? (
          <GradingView
            grading={grading}
            words={[]}
            onRetry={() => setGrading(null)}
          />
        ) : (
          <form onSubmit={submit}>
            <ChineseInput
              value={draft}
              onChange={setDraft}
              level={exercise.level}
              rows={3}
              maxLength={MAX_TRANSLATION_LENGTH}
              placeholder="Your Chinese translation (type pinyin for characters)"
              aria-label="Your Chinese translation"
              disabled={busy}
            />
            {limits.unavailable ? (
              <p className="notice">{limits.unavailable}</p>
            ) : (
              <p className="hint">
                Graded by AI. {limits.dailyLimit - limits.used} of{' '}
                {limits.dailyLimit} gradings left today.
              </p>
            )}
            <div className="exercise-actions">
              <button
                type="submit"
                className="primary"
                disabled={busy || !draft.trim() || limits.unavailable !== null}
              >
                {busy ? 'Grading…' : 'Grade'}
              </button>
            </div>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </form>
        )}
      </div>
      {next !== exercise._id && (
        <p>
          <button
            type="button"
            className={grading ? undefined : 'link'}
            disabled={busy}
            onClick={() => onOpen(next)}
          >
            {grading ? 'Next exercise' : 'Try another'}
          </button>
        </p>
      )}
    </article>
  );
}
