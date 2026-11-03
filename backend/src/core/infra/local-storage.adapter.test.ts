import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalStorageAdapter } from './local-storage.adapter.js';

describe('LocalStorageAdapter keys', () => {
  let root = '';
  beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'rt-storage-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it('stores the keys uploads actually use (hash or uuid plus extension)', async () => {
    const storage = new LocalStorageAdapter(root);
    const content = new Uint8Array([1, 2, 3]);
    await expect(storage.put({ key: `songs/${'a'.repeat(64)}.mp3`, content, contentType: 'audio/mpeg' })).resolves.toMatchObject({ size: 3 });
    await expect(storage.put({ key: 'avatars/2f3c19ca-a537-4d71-923e-1a386284dc10.png', content, contentType: 'image/png' })).resolves.toMatchObject({ size: 3 });
  });

  it.each(['../escape.mp3', 'songs/../../escape.mp3', 'songs/.env', '.hidden', 'songs//x.mp3', 'songs/x.mp3/', 'songs\\..\\x.mp3', '/etc/passwd'])(
    'rejects %s',
    async (key) => {
      const storage = new LocalStorageAdapter(root);
      await expect(storage.put({ key, content: new Uint8Array([1]), contentType: 'audio/mpeg' })).rejects.toThrow();
    },
  );
});
