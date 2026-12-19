import type { AnyObject, Connection } from 'mongoose';

/**
 * The collections holding a user's own data. Content (words, passages, audio)
 * comes from the seed, and sessions and push subscriptions belong to the
 * deployed app: copying them would sign prod browsers into local and point
 * local reminders at real devices.
 */
export const USER_COLLECTIONS = [
  'users',
  'reviewlogs',
  'questionanswers',
  'translationgradings',
] as const;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Whether every host in a MongoDB connection string is this machine. */
export function isLocalMongoUri(uri: string): boolean {
  const match = /^mongodb:\/\/([^/?]+)/.exec(uri);
  if (!match) return false; // mongodb+srv (Atlas) and anything else
  const hosts = match[1]!.slice(match[1]!.lastIndexOf('@') + 1).split(',');
  return hosts.every((host) => LOCAL_HOSTS.has(host.replace(/:\d+$/, '')));
}

const BATCH_SIZE = 1000;

/**
 * Makes each user collection in `target` a copy of `source`'s. The source is
 * only read. Documents keep their _ids, so references between them (userId)
 * still hold. Returns the number of documents copied per collection.
 */
export async function pullUserData(
  source: Connection,
  target: Connection,
  log: (message: string) => void = () => {},
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const name of USER_COLLECTIONS) {
    // The native collection, which skips the append-only hooks on review logs.
    const to = target.collection(name);
    await to.deleteMany({});
    let copied = 0;
    let batch: AnyObject[] = [];
    const flush = async () => {
      if (!batch.length) return;
      await to.insertMany(batch);
      copied += batch.length;
      batch = [];
    };
    for await (const doc of source.collection(name).find({})) {
      batch.push(doc);
      if (batch.length >= BATCH_SIZE) await flush();
    }
    await flush();
    counts[name] = copied;
    log(`${name}: ${copied}`);
  }
  return counts;
}
