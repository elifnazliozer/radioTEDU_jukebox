import type { Clock } from '../../core/ports/clock.port.js';
import type { LibraryContentKind, LibraryRepository, ListeningEventType } from './ports/library.repository.js';

export const DEFAULT_HISTORY_LIMIT = 50;
export const MAX_HISTORY_LIMIT = 200;

export interface ContentLabelsInput {
  title?: string | null;
  subtitle?: string | null;
  artwork_url?: string | null;
}

const labels = (input: ContentLabelsInput) => ({
  title: input.title ?? null,
  subtitle: input.subtitle ?? null,
  artworkUrl: input.artwork_url ?? null,
});

/** Mirrors the legacy `?limit=` handling: lenient integer parsing clamped to 1..200. */
export function normalizeHistoryLimit(raw: unknown) {
  const parsed = Number.parseInt(String(raw ?? String(DEFAULT_HISTORY_LIMIT)), 10);
  return Math.max(1, Math.min(Number.isFinite(parsed) ? parsed : DEFAULT_HISTORY_LIMIT, MAX_HISTORY_LIMIT));
}

export class LibraryService {
  constructor(private readonly repository: LibraryRepository, private readonly clock: Clock) {}

  async getLibrary(userId: string) {
    const [favorites, progress] = await Promise.all([
      this.repository.listFavorites(userId),
      this.repository.listProgress(userId),
    ]);
    return { favorites, progress };
  }

  async saveFavorite(userId: string, kind: LibraryContentKind, contentId: string, input: ContentLabelsInput) {
    return this.repository.upsertFavorite({ userId, kind, contentId, ...labels(input) });
  }

  async removeFavorite(userId: string, kind: LibraryContentKind, contentId: string) {
    const removed = await this.repository.deleteFavorite({ userId, kind, contentId });
    return { removed: removed > 0 };
  }

  async saveProgress(userId: string, episodeId: string, input: ContentLabelsInput & {
    position_seconds: number; duration_seconds: number; completed: boolean;
  }) {
    return this.repository.upsertProgress({
      userId,
      episodeId,
      positionSeconds: Math.floor(input.position_seconds),
      durationSeconds: Math.floor(input.duration_seconds),
      completed: input.completed,
      ...labels(input),
      now: this.clock.now(),
    });
  }

  async listHistory(userId: string, limit: number) {
    return { items: await this.repository.listHistory(userId, limit) };
  }

  async recordHistory(userId: string, input: ContentLabelsInput & {
    kind: LibraryContentKind; content_id: string; event_type: ListeningEventType;
    position_seconds?: number | null; duration_seconds?: number | null;
  }) {
    return this.repository.createHistoryEntry({
      userId,
      kind: input.kind,
      contentId: input.content_id,
      eventType: input.event_type,
      positionSeconds: input.position_seconds == null ? null : Math.floor(input.position_seconds),
      durationSeconds: input.duration_seconds == null ? null : Math.floor(input.duration_seconds),
      ...labels(input),
    });
  }

  async clearHistory(userId: string) {
    return { removed: await this.repository.clearHistory(userId) };
  }
}
