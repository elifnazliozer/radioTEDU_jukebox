import { describe, expect, it } from 'vitest';
import { LibraryService, normalizeHistoryLimit } from './library.service.js';
import type { FavoriteRow, HistoryRow, LibraryRepository, ProgressRow } from './ports/library.repository.js';
import { favoriteBodySchema, historyBodySchema, progressBodySchema } from './library.schema.js';

const USER_ID = 'user-1';
const NOW = new Date('2026-04-01T10:00:00.000Z');

function withoutUser<T extends { userId: string }>(row: T): Omit<T, 'userId'> {
  const copy: Partial<T> = { ...row };
  delete copy.userId;
  return copy as Omit<T, 'userId'>;
}

class InMemoryLibraryRepository implements LibraryRepository {
  favorites: (FavoriteRow & { userId: string })[] = [];
  progress: (ProgressRow & { userId: string })[] = [];
  history: (HistoryRow & { userId: string })[] = [];
  lastHistoryLimit = 0;

  async listFavorites(userId: string) {
    return this.favorites.filter((row) => row.userId === userId).map(withoutUser);
  }

  async listProgress(userId: string) {
    return this.progress.filter((row) => row.userId === userId).map(withoutUser);
  }

  async upsertFavorite(input: Parameters<LibraryRepository['upsertFavorite']>[0]) {
    const existing = this.favorites.find((row) => row.userId === input.userId && row.kind === input.kind && row.content_id === input.contentId);
    const labels = { title: input.title, subtitle: input.subtitle, artwork_url: input.artworkUrl };
    if (existing) Object.assign(existing, labels);
    else this.favorites.push({ userId: input.userId, kind: input.kind, content_id: input.contentId, ...labels, created_at: NOW });
    return withoutUser(existing ?? this.favorites.at(-1)!);
  }

  async deleteFavorite(input: Parameters<LibraryRepository['deleteFavorite']>[0]) {
    const before = this.favorites.length;
    this.favorites = this.favorites.filter((row) => !(row.userId === input.userId && row.kind === input.kind && row.content_id === input.contentId));
    return before - this.favorites.length;
  }

  async upsertProgress(input: Parameters<LibraryRepository['upsertProgress']>[0]) {
    this.progress = this.progress.filter((row) => !(row.userId === input.userId && row.content_id === input.episodeId));
    const row = {
      userId: input.userId, content_id: input.episodeId, title: input.title, subtitle: input.subtitle, artwork_url: input.artworkUrl,
      position_seconds: input.positionSeconds, duration_seconds: input.durationSeconds, completed: input.completed, updated_at: input.now,
    };
    this.progress.push(row);
    return { content_id: row.content_id, position_seconds: row.position_seconds, duration_seconds: row.duration_seconds, completed: row.completed, updated_at: row.updated_at };
  }

  async listHistory(userId: string, limit: number) {
    this.lastHistoryLimit = limit;
    return this.history.filter((row) => row.userId === userId).slice(0, limit).map(withoutUser);
  }

  async createHistoryEntry(input: Parameters<LibraryRepository['createHistoryEntry']>[0]) {
    const row = {
      userId: input.userId, id: `history-${this.history.length + 1}`, kind: input.kind, content_id: input.contentId, title: input.title,
      subtitle: input.subtitle, artwork_url: input.artworkUrl, event_type: input.eventType, position_seconds: input.positionSeconds,
      duration_seconds: input.durationSeconds, listened_at: NOW,
    };
    this.history.unshift(row);
    return { id: row.id, listened_at: row.listened_at };
  }

  async clearHistory(userId: string) {
    const before = this.history.length;
    this.history = this.history.filter((row) => row.userId !== userId);
    return before - this.history.length;
  }
}

function setup() {
  const repository = new InMemoryLibraryRepository();
  return { repository, service: new LibraryService(repository, { now: () => NOW }) };
}

describe('LibraryService favorites', () => {
  it('upserts favorites, refreshing labels, and reports whether a removal matched', async () => {
    const { repository, service } = setup();
    await service.saveFavorite(USER_ID, 'station', 'radio-1', { title: 'Old' });
    const saved = await service.saveFavorite(USER_ID, 'station', 'radio-1', { title: 'New', artwork_url: 'https://example.test/a.png' });

    expect(saved).toEqual({ kind: 'station', content_id: 'radio-1', title: 'New', subtitle: null, artwork_url: 'https://example.test/a.png', created_at: NOW });
    expect(repository.favorites).toHaveLength(1);
    await expect(service.removeFavorite(USER_ID, 'station', 'radio-1')).resolves.toEqual({ removed: true });
    await expect(service.removeFavorite(USER_ID, 'station', 'radio-1')).resolves.toEqual({ removed: false });
  });
});

describe('LibraryService progress and history', () => {
  it('floors progress seconds and returns favorites with progress in the library view', async () => {
    const { service } = setup();
    const saved = await service.saveProgress(USER_ID, 'episode-1', progressBodySchema.parse({ position_seconds: '12.9', duration_seconds: 300.7 }));

    expect(saved).toEqual({ content_id: 'episode-1', position_seconds: 12, duration_seconds: 300, completed: false, updated_at: NOW });
    await expect(service.getLibrary(USER_ID)).resolves.toEqual({
      favorites: [],
      progress: [{ content_id: 'episode-1', title: null, subtitle: null, artwork_url: null, position_seconds: 12, duration_seconds: 300, completed: false, updated_at: NOW }],
    });
  });

  it('records, lists and clears listening history', async () => {
    const { repository, service } = setup();
    const body = historyBodySchema.parse({ kind: 'podcast_episode', content_id: ' episode-1 ', position_seconds: 5.5, duration_seconds: null });

    await expect(service.recordHistory(USER_ID, body)).resolves.toEqual({ id: 'history-1', listened_at: NOW });
    expect(repository.history[0]).toMatchObject({ content_id: 'episode-1', event_type: 'play', position_seconds: 5, duration_seconds: null });
    await expect(service.listHistory(USER_ID, 50)).resolves.toMatchObject({ items: [{ id: 'history-1' }] });
    await expect(service.clearHistory(USER_ID)).resolves.toEqual({ removed: 1 });
  });

  it('parses the history limit like the legacy route', () => {
    expect(normalizeHistoryLimit(undefined)).toBe(50);
    expect(normalizeHistoryLimit('abc')).toBe(50);
    expect(normalizeHistoryLimit('0')).toBe(1);
    expect(normalizeHistoryLimit('999')).toBe(200);
    expect(normalizeHistoryLimit('25items')).toBe(25);
  });
});

describe('library request schemas', () => {
  it('keeps the legacy limits and strips unknown keys', () => {
    expect(favoriteBodySchema.parse({ title: '  Hi  ', extra: true })).toEqual({ title: 'Hi' });
    expect(progressBodySchema.safeParse({ position_seconds: -1, duration_seconds: 1 }).success).toBe(false);
    expect(progressBodySchema.safeParse({ position_seconds: 1, duration_seconds: 60 * 60 * 24 * 30 + 1 }).success).toBe(false);
    expect(historyBodySchema.safeParse({ kind: 'song', content_id: 'x' }).success).toBe(false);
    expect(historyBodySchema.safeParse({ kind: 'station', content_id: '   ' }).success).toBe(false);
  });
});
