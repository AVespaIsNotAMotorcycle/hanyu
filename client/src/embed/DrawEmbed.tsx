import { useState } from 'react';
import type { EmbedCharacterResponse, HandwritingResult } from '@hanyu/shared';
import {
  drawingVerdict,
  HandwritingPrompt,
  HandwritingQuiz,
} from '../HandwritingQuiz';
import type { EmbedViewProps } from './EmbedApp';

/** Write one character from memory, stroke by stroke. */
export function DrawEmbed({
  data: { character, word, next },
  onOpen,
}: EmbedViewProps<EmbedCharacterResponse>) {
  const [result, setResult] = useState<HandwritingResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  return (
    <section className="card">
      {word ? (
        <HandwritingPrompt
          word={word}
          character={character._id}
          revealed={result !== null}
        />
      ) : (
        <p>{character.definition}</p>
      )}
      <HandwritingQuiz key={attempt} character={character} onDone={setResult} />
      {result && (
        <>
          <p role="status">{drawingVerdict(result)}</p>
          <div className="embed-actions">
            <button
              type="button"
              onClick={() => {
                setResult(null);
                setAttempt(attempt + 1);
              }}
            >
              Again
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => onOpen(next)}
            >
              Next character
            </button>
          </div>
        </>
      )}
    </section>
  );
}
