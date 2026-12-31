import { useEffect, useState } from 'react';
import {
  displayPinyin,
  UNKNOWN_COMPONENT,
  type CharacterComponent,
  type CharacterContent,
  type ComponentRole,
} from '@hanyu/shared';
import { loadCharacters } from './local/content';
import { useLocalData } from './local/LocalData';
import { partColor } from './partColor';

const ROLES: Record<ComponentRole, string> = {
  meaning: 'meaning',
  sound: 'sound',
  both: 'meaning and sound',
};

/** The first sense is enough to recognize a part by. */
export const gloss = (definition: string | null) => definition?.split(';')[0];

/**
 * What each character is made of: its parts (and theirs), which of them hint at the
 * meaning or the sound, and how they fit together. Closed until asked for
 * unless `defaultOpen`, and loaded (then cached on the device) when first
 * opened.
 */
export function CharacterBreakdown({
  characters,
  defaultOpen = false,
  onToggle,
}: {
  characters: readonly string[];
  defaultOpen?: boolean;
  /** Told when the section opens (also when it starts open) or closes. */
  onToggle?: (open: boolean) => void;
}) {
  const { store } = useLocalData();
  const [open, setOpen] = useState(defaultOpen);
  const [loaded, setLoaded] = useState<Map<string, CharacterContent> | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const ids = characters.join('');

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError(null);
    loadCharacters(store, [...ids])
      .then((map) => {
        if (!cancelled) setLoaded(map);
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [open, store, ids]);

  if (characters.length === 0) return null;
  return (
    <details
      className="breakdown"
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        onToggle?.(event.currentTarget.open);
      }}
    >
      <summary>
        {characters.length === 1 ? 'Character parts' : 'Characters and parts'}
      </summary>
      {error ? (
        <p className="error" role="alert">
          Couldn’t load the parts: {error}
        </p>
      ) : !loaded ? (
        <p className="hint">Loading…</p>
      ) : (
        <>
          {characters.map((id) => (
            <Character
              key={id}
              id={id}
              character={loaded.get(id)}
              heading={characters.length > 1}
            />
          ))}
          <PartsCredit />
        </>
      )}
    </details>
  );
}

export function PartsCredit() {
  return (
    <p className="credit">
      Parts:{' '}
      <a href="https://github.com/skishore/makemeahanzi">Make Me a Hanzi</a>,{' '}
      <a href="/licenses/MAKEMEAHANZI-LGPL.txt">LGPL</a>
    </p>
  );
}

function Character({
  id,
  character,
  heading,
}: {
  id: string;
  character: CharacterContent | undefined;
  /** Name the character: only needed to tell several apart. */
  heading: boolean;
}) {
  // Not downloaded (offline), or cached before parts existed.
  if (!character?.components) {
    return (
      <section>
        <p>
          <span lang="zh-Hans" className="breakdown-char">
            {id}
          </span>{' '}
          <span className="hint">Not on this device yet. Try online.</span>
        </p>
      </section>
    );
  }
  const { readings, definition, radical, decomposition, etymology } = character;
  // Neutral-tone readings come from particular words (是 in 但是).
  const toned = readings.filter((r) => !r.endsWith('5'));
  const parts = character.components.filter((c) => !c.outside);
  const outside = character.components.filter((c) => c.outside);
  const listed = character.components.some((c) => c.char === radical);
  // A sound-and-meaning character's hint only repeats the meaning part's gloss.
  const hint = etymology?.type !== 'pictophonetic' && etymology?.hint;
  return (
    <section>
      {heading && (
        <p>
          <span lang="zh-Hans" className="breakdown-char">
            {id}
          </span>{' '}
          <span lang="zh-Latn-pinyin">
            {(toned.length > 0 ? toned : readings)
              .map(displayPinyin)
              .join(', ')}
          </span>{' '}
          {definition && `· ${definition}`}
        </p>
      )}
      {parts.length > 0 ? (
        <ul>
          {parts.map((part, i) => (
            <Part
              key={part.char}
              part={part}
              color={partColor(i)}
              radical={part.char === radical}
            />
          ))}
        </ul>
      ) : (
        <p className="hint">No smaller parts listed.</p>
      )}
      {parts.length > 0 && decomposition?.includes(UNKNOWN_COMPONENT) && (
        <p className="hint">Plus a part the dictionary doesn’t name.</p>
      )}
      {outside.length > 0 && (
        <>
          <p className="hint">Also named in its origin:</p>
          <ul>
            {outside.map((part) => (
              <Part
                key={part.char}
                part={part}
                radical={part.char === radical}
              />
            ))}
          </ul>
        </>
      )}
      {hint && <p>{hint}</p>}
      {/* Tagged in the list when it's there; a few radicals aren't (丶 in 举). */}
      {radical && radical !== id && !listed && (
        <p className="hint">
          Radical: <span lang="zh-Hans">{radical}</span>
        </p>
      )}
    </section>
  );
}

/** A part with its gloss, and under it the smaller parts it's made of. */
export function Part({
  part,
  color,
  radical = false,
}: {
  part: CharacterComponent;
  color?: string;
  radical?: boolean;
}) {
  return (
    <li>
      <span lang="zh-Hans" className="breakdown-part" style={{ color }}>
        {part.char}
        {part.count && ` ×${part.count}`}
      </span>
      {part.pinyin && <span lang="zh-Latn-pinyin">{part.pinyin}</span>}
      {part.definition && <span>{gloss(part.definition)}</span>}
      {part.role && <span className="badge">{ROLES[part.role]}</span>}
      {radical && <span className="badge">radical</span>}
      {part.parts && (
        // In the part's own color: they're the same strokes.
        <ul aria-label={`Parts of ${part.char}`}>
          {part.parts.map((sub) => (
            <Part key={sub.char} part={sub} color={color} />
          ))}
        </ul>
      )}
    </li>
  );
}
