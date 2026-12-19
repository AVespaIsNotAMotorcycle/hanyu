import { describe, expect, it } from 'vitest';
import { isLocalMongoUri } from '../src/pullProd.js';

describe('isLocalMongoUri', () => {
  it('accepts only databases on this machine', () => {
    expect(isLocalMongoUri('mongodb://localhost:27017/hanyu')).toBe(true);
    expect(isLocalMongoUri('mongodb://user:pw@127.0.0.1/hanyu')).toBe(true);
    expect(isLocalMongoUri('mongodb+srv://u:p@cluster.mongodb.net/hanyu')).toBe(
      false,
    );
    expect(isLocalMongoUri('mongodb://localhost,evil.example/hanyu')).toBe(
      false,
    );
    expect(isLocalMongoUri('mongodb://u:localhost@evil.example/hanyu')).toBe(
      false,
    );
  });
});
