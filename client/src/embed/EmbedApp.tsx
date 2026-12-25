import { useEffect, useState, type ComponentType } from 'react';
import { getJson } from '../api';
import { ConverseEmbed } from './ConverseEmbed';
import { DrawEmbed } from './DrawEmbed';
import { embedApi, parseEmbedPath, type EmbedKind } from './embedPath';
import { TranslateEmbed } from './TranslateEmbed';

/** An embed's view of one item, once loaded; `onOpen` moves on to another. */
export interface EmbedViewProps<T> {
  data: T;
  onOpen: (id: string) => void;
}

// Each embed: where its items come from, and what shows them.
const EMBEDS: Record<
  EmbedKind,
  { api: string; View: ComponentType<EmbedViewProps<never>> }
> = {
  draw: { api: 'characters', View: DrawEmbed },
  translate: { api: 'translate', View: TranslateEmbed },
  converse: { api: 'conversations', View: ConverseEmbed },
};

/** One part of the app on someone else's page, without an account. */
export function EmbedApp({ path }: { path: string }) {
  const embed = parseEmbedPath(path);
  return (
    <main>
      {embed ? (
        <Item kind={embed.kind} start={embed.id} />
      ) : (
        <p className="error">There’s nothing to show at this address.</p>
      )}
      <footer className="embed-footer">
        <a href="/">汉语 Hanyu</a>
        <a href="/privacy">Privacy</a>
        <a href="/credits">Credits</a>
      </footer>
    </main>
  );
}

function Item({ kind, start }: { kind: EmbedKind; start: string | null }) {
  // `turn` tells opening the same item again from the first time.
  const [open, setOpen] = useState({ id: start, turn: 0 });
  const [loaded, setLoaded] = useState<{ data: unknown; turn: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const { api, View } = EMBEDS[kind];

  useEffect(() => {
    let cancelled = false;
    getJson<unknown>(embedApi(api, open.id))
      .then((data) => {
        if (cancelled) return;
        setLoaded({ data, turn: open.turn });
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [api, open]);

  if (error) {
    return (
      <>
        <p className="error" role="alert">
          {error}
        </p>
        <p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setOpen({ ...open });
            }}
          >
            Try again
          </button>
        </p>
      </>
    );
  }
  if (!loaded) return <p className="status">Loading…</p>;
  return (
    <View
      key={loaded.turn}
      data={loaded.data as never}
      onOpen={(id) => setOpen({ id, turn: open.turn + 1 })}
    />
  );
}
