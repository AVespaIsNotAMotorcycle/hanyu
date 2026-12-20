import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  MAX_CONVERSATION_TURNS,
  isHanziToken,
  MAX_LEARNER_MESSAGE_LENGTH,
  type AuthUser,
  type ConversationLimits,
  type ConversationReport,
  type ConversationResponse,
  type ConversationStatus,
  type CardSummary,
  type ConversationTurn,
  type Correction,
  type CorrectionStatus,
  type ToolCallRecord,
  type TurnLookup,
} from '@hanyu/shared';
import { ApiError, deleteJson, getJson, postJson } from './api';
import { Report } from './ConversationReport';
import { useStudyData } from './local/LocalData';
import { PinyinSuggestions } from './PinyinSuggestions';
import { WordLookup } from './Reading';
import { announceConversationLimits } from './local/conversationLimits';
import { segmentMessage } from './corrections';
import { streamTurn } from './conversationStream';

/** The exchange being sent: the learner's message until it's saved, and the reply so far. */
interface Draft {
  learner: string | null;
  reply: string;
  tools: ToolCallRecord[];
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

function Message({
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
    user: AuthUser;
    summaries: ReadonlyMap<string, CardSummary>;
    onUserChange: (user: AuthUser) => void;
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
        <WordLookup
          key={selected.at}
          token={selected.text}
          isName={lookup.parts.names.includes(selected.text)}
          entries={lookup.parts.words.filter(
            (w) => w.simplified === selected.text,
          )}
          user={lookup.user}
          summaries={lookup.summaries}
          onUserChange={lookup.onUserChange}
          onClose={() => setSelected(null)}
        />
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

const SHOW_CORRECTIONS_KEY = 'hanyu.conversation.corrections';

/** Whether to show corrections: on unless turned off on this device. */
function useShowCorrections(): [boolean, (show: boolean) => void] {
  const [show, setShow] = useState(() => {
    try {
      return localStorage.getItem(SHOW_CORRECTIONS_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  return [
    show,
    (next) => {
      setShow(next);
      try {
        localStorage.setItem(SHOW_CORRECTIONS_KEY, next ? 'on' : 'off');
      } catch {
        // Storage unavailable: the choice lasts until the page closes.
      }
    },
  ];
}

/** One conversation: the messages so far, and a box to write the next. */
export function Conversation({
  id,
  user,
  onUserChange,
  onBack,
  onDeleted,
}: {
  id: string;
  user: AuthUser;
  onUserChange: (user: AuthUser) => void;
  onBack: () => void;
  onDeleted: () => void;
}) {
  const [data, setData] = useState<ConversationResponse | null>(null);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [limits, setLimits] = useState<ConversationLimits | null>(null);
  const [status, setStatus] = useState<ConversationStatus>('active');
  const [report, setReport] = useState<ConversationReport | null>(null);
  // Finishing, or writing the report (which takes a few seconds).
  const [finishing, setFinishing] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [text, setText] = useState('');
  const [showCorrections, setShowCorrections] = useShowCorrections();
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const { data: study } = useStudyData(user.settings);
  // For pinyin suggestions: where the caret is, and whether an input method
  // is composing (it has candidates of its own).
  const [caret, setCaret] = useState(0);
  const [composing, setComposing] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  // Put the caret after a word chosen from the suggestions.
  useLayoutEffect(() => {
    if (pendingCaret.current !== null && box.current) {
      box.current.focus();
      box.current.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [text]);

  useEffect(() => {
    getJson<ConversationResponse>(`/conversations/${encodeURIComponent(id)}`)
      .then((response) => {
        setData(response);
        setTurns(response.turns);
        setLimits(response.limits);
        setStatus(response.conversation.status);
        setReport(response.report);
        // Finished, but the report never arrived (or the reader left first).
        if (response.conversation.status === 'finished' && !response.report) {
          void writeReport();
        }
      })
      .catch((err: unknown) =>
        setLoadError(
          err instanceof ApiError && err.status === 404
            ? 'That conversation doesn’t exist any more.'
            : String(err),
        ),
      );
    // Leaving mid-reply stops it.
    return () => abort.current?.abort();
  }, [id]);

  // Keep the newest words in view as the reply streams in.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [turns, draft]);

  if (loadError) {
    return (
      <>
        <p className="error">{loadError}</p>
        <button type="button" className="link" onClick={onBack}>
          ← Conversations
        </button>
      </>
    );
  }
  if (!data) return <p className="status">Loading conversation…</p>;

  const finished = status === 'finished';
  const sending = draft !== null;
  const sent = turns.filter((t) => t.role === 'learner').length;
  const full = sent >= MAX_CONVERSATION_TURNS;
  const blocked = limits?.unavailable ?? null;

  async function send() {
    const message = text.trim();
    if (!message || sending || full || blocked) return;
    const controller = new AbortController();
    abort.current = controller;
    setError(null);
    setText('');
    setCaret(0);
    setDraft({ learner: message, reply: '', tools: [] });
    let saved: string | null = null;
    try {
      await streamTurn(
        id,
        message,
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
            case 'tool':
              setDraft((d) => d && { ...d, tools: [...d.tools, event.tool] });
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
              announceConversationLimits();
              break;
            case 'error':
              throw new Error(event.error);
          }
        },
        controller.signal,
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      // The server dropped the exchange, so the message goes back in the box.
      setTurns((all) => all.filter((t) => t._id !== saved));
      setDraft(null);
      setText(message);
      setError(err instanceof Error ? err.message : String(err));
      // A failed exchange still counts against the limit.
      announceConversationLimits();
      if (err instanceof ApiError && err.status === 429) {
        getJson<ConversationLimits>('/conversations/limits')
          .then(setLimits)
          .catch(() => {});
      }
    }
  }

  /** Asks for the report; the server writes it once and keeps it. */
  async function writeReport() {
    setFinishing(true);
    setReportError(null);
    try {
      const response = await postJson<ConversationResponse>(
        `/conversations/${encodeURIComponent(id)}/report`,
      );
      setReport(response.report);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : String(err));
    } finally {
      setFinishing(false);
    }
  }

  async function finish() {
    if (
      !window.confirm(
        'Finish this conversation? You won’t be able to send more messages, and you’ll get your lesson report.',
      )
    ) {
      return;
    }
    setError(null);
    setFinishing(true);
    try {
      await postJson<ConversationResponse>(
        `/conversations/${encodeURIComponent(id)}/finish`,
      );
      setStatus('finished');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setFinishing(false);
      return;
    }
    await writeReport();
  }

  async function remove() {
    if (!window.confirm('Delete this conversation?')) return;
    try {
      await deleteJson(`/conversations/${encodeURIComponent(id)}`);
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send();
  }

  const left = limits ? Math.max(0, limits.dailyLimit - limits.used) : null;
  return (
    <section className="chat">
      <p className="session-bar">
        <button type="button" className="link" onClick={onBack}>
          ← Conversations
        </button>
        <span>{data.scenario.title}</span>
        {!finished && sent > 0 ? (
          <button
            type="button"
            className="link"
            disabled={sending || finishing}
            onClick={() => void finish()}
          >
            Finish
          </button>
        ) : null}
        <button type="button" className="link" onClick={() => void remove()}>
          Delete
        </button>
      </p>
      {finished && (
        <>
          {report ? (
            <Report report={report} user={user} onUserChange={onUserChange} />
          ) : finishing ? (
            <p className="status" role="status">
              Writing your lesson…
            </p>
          ) : (
            <>
              <p className="error" role="alert">
                {reportError ?? 'The lesson report isn’t ready.'}
              </p>
              <p>
                <button type="button" onClick={() => void writeReport()}>
                  Try again
                </button>
              </p>
            </>
          )}
          <h2>The conversation</h2>
        </>
      )}
      <label className="chat-toggle">
        <input
          type="checkbox"
          checked={showCorrections}
          onChange={(event) => setShowCorrections(event.target.checked)}
        />{' '}
        Show corrections
      </label>
      <ol className="chat-log" aria-live="polite">
        {turns.map((turn) => (
          <Message
            key={turn._id}
            role={turn.role}
            text={turn.text}
            tools={turn.toolCalls}
            corrections={showCorrections ? turn.corrections : []}
            correctionStatus={showCorrections ? turn.correctionStatus : null}
            lookup={
              turn.lookup && study
                ? {
                    parts: turn.lookup,
                    user,
                    summaries: study.summaries,
                    onUserChange,
                  }
                : undefined
            }
          />
        ))}
        {draft?.learner && <Message role="learner" text={draft.learner} />}
        {draft && (
          <Message
            role="partner"
            text={draft.reply || '…'}
            tools={draft.tools}
            pending
          />
        )}
      </ol>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {finished ? null : full ? (
        <p className="notice">
          That’s {MAX_CONVERSATION_TURNS} messages. Start a new conversation to
          keep practicing.
        </p>
      ) : blocked ? (
        <p className="notice">{blocked}</p>
      ) : (
        <>
          {!sending && (
            <PinyinSuggestions
              text={text}
              caret={caret}
              level={data?.scenario.level ?? 1}
              disabled={composing}
              onReplace={(next) => {
                pendingCaret.current = next.caret;
                setText(next.text);
                setCaret(next.caret);
              }}
            />
          )}
          <form className="chat-form" onSubmit={submit}>
            <textarea
              ref={box}
              lang="zh-Hans"
              rows={2}
              value={text}
              maxLength={MAX_LEARNER_MESSAGE_LENGTH}
              placeholder="用中文写… (or in pinyin)"
              aria-label="Your message, in Chinese or pinyin"
              disabled={sending}
              onChange={(event) => {
                setText(event.target.value);
                setCaret(event.target.selectionStart);
              }}
              onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onKeyDown={(event) => {
                // Enter sends; Shift+Enter breaks the line. Enter that confirms
                // an input method's candidate (keyCode 229 on Safari) doesn't.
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
        </>
      )}
      <p className="hint chat-meta">
        {sent} of {MAX_CONVERSATION_TURNS} messages
        {!finished && left !== null && ` · ${left} left in the last 24 hours`}
      </p>
      <div ref={end} className="chat-end" aria-hidden="true" />
    </section>
  );
}
