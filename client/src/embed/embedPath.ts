export type EmbedKind = 'draw' | 'translate' | 'converse';

const KINDS: readonly string[] = ['draw', 'translate', 'converse'];

/**
 * What an embed's address asks for: `/embed/draw/学`, or `/embed/draw` for the
 * starter. Null if there's no such embed.
 */
export function parseEmbedPath(
  pathname: string,
): { kind: EmbedKind; id: string | null } | null {
  const [root, kind, id, ...rest] = pathname.split('/').filter(Boolean);
  if (root !== 'embed' || !kind || !KINDS.includes(kind) || rest.length) {
    return null;
  }
  try {
    return {
      kind: kind as EmbedKind,
      id: id ? decodeURIComponent(id) : null,
    };
  } catch {
    // A stray % in the address.
    return null;
  }
}

/** An API path with an optional ID on the end. */
export const embedApi = (path: string, id: string | null) =>
  `/embed/${path}${id === null ? '' : `/${encodeURIComponent(id)}`}`;
