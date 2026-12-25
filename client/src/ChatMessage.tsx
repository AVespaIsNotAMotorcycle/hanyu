import { Fragment, useState, type ReactNode } from 'react';
import {
  isHanziToken,
  type Correction,
  type CorrectionStatus,
  type ToolCallRecord,
  type TurnLookup,
  type WordNote,
} from '@hanyu/shared';
import { segmentMessage } from './corrections';

/** A word tapped in a partner message, for its look-up panel. */
export interface TappedWord {
  token: string;
  /** One of the scenario's names, not an HSK word. */
  isName: boolean;
  entries: WordNote[];
  onClose: () => void;
}

function Tools({ tools }: { tools: readonly ToolCallRecord[] }) {
  if (tools.length === 0) return null;
  return (
    <div className="chat-tools">
      {tools.map((t, i) => (
        <span key={i} className={t.ok ? undefined : 'failed'}>
          {t.summary}
        </span>
      ))}
    </div>
  );
}

const CATEGORY_LABELS: Record<Correction['category'], string> = {
  grammar: 'Grammar',
  'word-choice': 'Word choice',
  characters: 'Characters',
  naturalness: 'Naturalness',
};

/** What was wrong in a message, each mistake with its fix and why. */
function Corrections({ corrections }: { corrections: readonly Correction[] }) {
  return (
    <ul className="chat-corrections">
      {corrections.map((c, i) => (
        <li key={i} className={c.severity}>
          <span lang="zh-Hans">
            <del>{c.span}</del> → <ins>{c.suggestion}</ins>
          </span>
          <span className="why">
            {CATEGORY_LABELS[c.category]}: {c.explanation}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One message in a conversation, with its corrections or words to tap. */
export function Message({
  role,
  text,
  tools = [],
  corrections = [],
  correctionStatus = null,
  pending = false,
  lookup,
}: {
  role: 'learner' | 'partner';
  text: string;
  tools?: readonly ToolCallRecord[];
  /** Shown only when given: the learner's own messages, if corrections are on. */
  corrections?: readonly Correction[];
  /** For a learner message, whether the check ran; shown only with corrections on. */
  correctionStatus?: CorrectionStatus | null;
  pending?: boolean;
  /** For a saved partner message: its words, to tap for a look-up. */
  lookup?: {
    parts: TurnLookup;
    render: (word: TappedWord) => ReactNode;
  };
}) {
  const [selected, setSelected] = useState<{ at: number; text: string } | null>(
    null,
  );
  return (
    <li className={`chat-message ${role} ${pending ? 'pending' : ''}`}>
      <p lang="zh-Hans">
        {lookup
          ? lookup.parts.tokens.map((token, i) =>
              isHanziToken(token) ? (
                <button
                  key={i}
                  type="button"
                  className="token"
                  aria-pressed={selected?.at === i}
                  onClick={() =>
                    setSelected(
                      selected?.at === i ? null : { at: i, text: token },
                    )
                  }
                >
                  {token}
                </button>
              ) : (
                <span key={i}>{token}</span>
              ),
            )
          : segmentMessage(text, corrections).map((segment, i) =>
              segment.correction ? (
                <mark key={i} className={segment.correction.severity}>
                  {segment.text}
                </mark>
              ) : (
                segment.text
              ),
            )}
        {pending && <span className="visually-hidden"> (writing…)</span>}
      </p>
      {lookup && selected && (
        <Fragment key={selected.at}>
          {lookup.render({
            token: selected.text,
            isName: lookup.parts.names.includes(selected.text),
            entries: lookup.parts.words.filter(
              (w) => w.simplified === selected.text,
            ),
            onClose: () => setSelected(null),
          })}
        </Fragment>
      )}
      {corrections.length > 0 ? (
        <Corrections corrections={corrections} />
      ) : correctionStatus === 'checked' ? (
        <p className="chat-check ok">No mistakes found</p>
      ) : correctionStatus === 'failed' ? (
        <p className="chat-check failed">Couldn’t check this message</p>
      ) : null}
      <Tools tools={tools} />
    </li>
  );
}
