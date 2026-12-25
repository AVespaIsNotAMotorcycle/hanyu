import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  displayPinyin,
  MAX_CONVERSATION_TURNS,
  MAX_LEARNER_MESSAGE_LENGTH,
  type ConversationTurn,
  type EmbedConversationResponse,
  type EmbedTurnRequest,
} from '@hanyu/shared';
import { Message, type TappedWord } from '../ChatMessage';
import { streamReply } from '../conversationStream';
import { ChineseInput } from './ChineseInput';
import type { EmbedViewProps } from './EmbedApp';
import { embedApi } from './embedPath';

/** A tapped word's reading and meaning. */
function Lookup({ token, isName, entries, onClose }: TappedWord) {
  return (
    <aside className="lookup" aria-label={`Look up ${token}`}>
      <button
        type="button"
        className="link close"
        onClick={onClose}
        aria-label="Close"
      >
        ✕
      </button>
      {entries.length === 0 ? (
        <p>
          <span lang="zh-Hans">{token}</span>{' '}
          <span className="hint">
            {isName ? 'A name.' : 'Not in the HSK word lists.'}
          </span>
        </p>
      ) : (
        entries.map((word) => (
          <p key={word._id}>
            <span lang="zh-Hans">{word.simplified}</span>{' '}
            <span lang="zh-Latn-pinyin">
              {displayPinyin(word.citationPinyin)}
            </span>{' '}
            {word.definitions.slice(0, 3).join('; ')}
          </p>
        ))
      )}
    </aside>
  );
}

const renderLookup = (word: TappedWord) => <Lookup {...word} />;

/** The exchange being sent: the message until it's accepted, and the reply so far. */
interface Draft {
  learner: string | null;
  reply: string;
}

/** Chat with the AI partner about one scenario. Reloading starts it over. */
export function ConverseEmbed({
  data,
  onOpen,
}: EmbedViewProps<EmbedConversationResponse>) {
  const { scenario, opening, lookup, next } = data;
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [limits, setLimits] = useState(data.limits);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);

  // Leaving mid-reply stops it.
  useEffect(() => () => abort.current?.abort(), []);

  // Scrolls the log itself: scrollIntoView could move the page around the frame.
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [turns, draft]);

  const sending = draft !== null;
  const full = turns.length >= MAX_CONVERSATION_TURNS * 2;

  async function send() {
    const message = text.trim();
    if (!message || sending || full || limits.unavailable) return;
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setText('');
    setDraft({ learner: message, reply: '' });
    let saved: string | null = null;
    const body: EmbedTurnRequest = {
      text: message,
      conversationId: turns[0]?.conversationId,
    };
    try {
      await streamReply(
        `/api${embedApi('conversations', scenario._id)}/turns`,
        body,
        (event) => {
          switch (event.type) {
            case 'turn':
              saved = event.turn._id;
              setTurns((all) => [...all, event.turn]);
              setDraft((d) => d && { ...d, learner: null });
              break;
            case 'delta':
              setDraft((d) => d && { ...d, reply: d.reply + event.text });
              break;
            case 'correction':
              setTurns((all) =>
                all.map((t) =>
                  t._id === event.turnId
                    ? {
                        ...t,
                        corrections: event.corrections,
                        correctionStatus: event.status,
                      }
                    : t,
                ),
              );
              break;
            case 'done':
              setTurns((all) => [...all, event.turn]);
              setLimits(event.limits);
              setDraft(null);
              break;
            case 'error':
              throw new Error(event.error);
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      // The server kept nothing of the exchange, so the message goes back in the box.
      setTurns((all) => all.filter((t) => t._id !== saved));
      setDraft(null);
      setText(message);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <section className="chat embed-chat">
      <p className="session-bar">
        <span>{scenario.title}</span>
        {next !== scenario._id && (
          <button
            type="button"
            className="link"
            disabled={sending}
            onClick={() => onOpen(next)}
          >
            Try another
          </button>
        )}
      </p>
      <div className="embed-log" ref={log}>
        <ol className="chat-log" aria-live="polite">
          <Message
            role="partner"
            text={opening}
            lookup={{ parts: lookup, render: renderLookup }}
          />
          {turns.map((turn) => (
            <Message
              key={turn._id}
              role={turn.role}
              text={turn.text}
              corrections={turn.corrections}
              correctionStatus={turn.correctionStatus}
              lookup={
                turn.lookup && { parts: turn.lookup, render: renderLookup }
              }
            />
          ))}
          {draft?.learner && <Message role="learner" text={draft.learner} />}
          {draft && (
            <Message role="partner" text={draft.reply || '…'} pending />
          )}
        </ol>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {full ? (
        <p className="notice">
          That’s {MAX_CONVERSATION_TURNS} messages, the end of this
          conversation.
        </p>
      ) : limits.unavailable ? (
        <p className="notice">{limits.unavailable}</p>
      ) : (
        <form
          className="chat-form"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void send();
          }}
        >
          <ChineseInput
            value={text}
            onChange={setText}
            level={scenario.level}
            rows={2}
            maxLength={MAX_LEARNER_MESSAGE_LENGTH}
            placeholder="用中文写… (or in pinyin)"
            aria-label="Your message, in Chinese or pinyin"
            disabled={sending}
            onKeyDown={(event) => {
              // Enter sends, unless it's confirming an input method's candidate
              // (keyCode 229 on Safari).
              if (
                event.key === 'Enter' &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.keyCode !== 229
              ) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <button
            type="submit"
            className="primary"
            disabled={sending || !text.trim()}
          >
            Send
          </button>
        </form>
      )}
      <p className="hint chat-meta">
        An AI partner. {Math.max(0, limits.dailyLimit - limits.used)} of{' '}
        {limits.dailyLimit} messages left today.
      </p>
    </section>
  );
}
