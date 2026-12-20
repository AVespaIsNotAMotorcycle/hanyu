import { useEffect, useMemo, useState } from 'react';
import {
  applyCandidate,
  buildPinyinIndex,
  compositionBefore,
  convertAllPinyin,
  pinyinCandidates,
  type HskLevel,
  type PinyinIndex,
  type WordNote,
  type WordsResponse,
} from '@hanyu/shared';
import { getJson } from './api';

// The HSK words up to a level, fetched once per page load and shared.
const levels = new Map<HskLevel, Promise<WordNote[]>>();

function wordsOfLevel(level: HskLevel): Promise<WordNote[]> {
  let loading = levels.get(level);
  if (!loading) {
    loading = getJson<WordsResponse>(`/words?level=${level}`).then(
      (page) => page.words,
    );
    // A failed fetch is tried again next time.
    loading.catch(() => levels.delete(level));
    levels.set(level, loading);
  }
  return loading;
}

/** An index of the HSK words up to `level`, loaded once `wanted`; null until then. */
function usePinyinIndex(level: HskLevel, wanted: boolean): PinyinIndex | null {
  const [index, setIndex] = useState<PinyinIndex | null>(null);
  useEffect(() => {
    if (!wanted || index) return;
    let cancelled = false;
    Promise.all(
      Array.from({ length: level }, (_, i) =>
        wordsOfLevel((i + 1) as HskLevel),
      ),
    )
      .then((lists) => {
        if (!cancelled) setIndex(buildPinyinIndex(lists.flat()));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [level, wanted, index]);
  return index;
}

/**
 * For learners typing pinyin because their keyboard has no Chinese input: the
 * words the pinyin before the caret could spell, to tap in place of it, and a
 * button that converts the whole message. Nothing shows for text that isn't
 * pinyin.
 */
export function PinyinSuggestions({
  text,
  caret,
  level,
  disabled,
  onReplace,
}: {
  text: string;
  caret: number;
  /** The words offered come from HSK 1 up to this level. */
  level: HskLevel;
  /** An input method is composing; it offers its own candidates. */
  disabled: boolean;
  onReplace: (next: { text: string; caret: number }) => void;
}) {
  const index = usePinyinIndex(level, !disabled && /[a-z]/i.test(text));
  const composition = useMemo(
    () => (disabled ? null : compositionBefore(text, caret)),
    [text, caret, disabled],
  );
  const candidates = useMemo(
    () =>
      composition && index
        ? pinyinCandidates(index, composition.syllables)
        : [],
    [composition, index],
  );
  const all = useMemo(
    () => (index && !disabled ? convertAllPinyin(text, index) : null),
    [text, index, disabled],
  );
  const canConvertAll = all !== null && all.text !== text;
  if (candidates.length === 0 && !canConvertAll) return null;

  return (
    <div className="chat-suggest" role="group" aria-label="Pinyin suggestions">
      {composition &&
        candidates.map((candidate) => (
          <button
            key={`${candidate.wordId}:${candidate.syllables}`}
            type="button"
            title={candidate.gloss}
            // Keeps the caret in the message.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() =>
              onReplace(applyCandidate(text, composition, candidate))
            }
          >
            <span lang="zh-Hans">{candidate.text}</span>{' '}
            <span className="hint" lang="zh-Latn-pinyin">
              {candidate.pinyin}
            </span>
          </button>
        ))}
      {canConvertAll && (
        <button
          type="button"
          className="link"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onReplace(all)}
        >
          Convert all to characters
        </button>
      )}
    </div>
  );
}
