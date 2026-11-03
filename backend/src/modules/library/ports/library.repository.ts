export type LibraryContentKind = 'station' | 'podcast_show' | 'podcast_episode';
export type ListeningEventType = 'play' | 'resume' | 'complete';

// Row shapes mirror the legacy SQL projections of `routes/memberLibrary.ts`.
export interface FavoriteRow {
  kind: string; content_id: string; title: string | null; subtitle: string | null; artwork_url: string | null; created_at: Date;
}

export interface ProgressRow {
  content_id: string; title: string | null; subtitle: string | null; artwork_url: string | null;
  position_seconds: number; duration_seconds: number; completed: boolean; updated_at: Date;
}

export type SavedProgressRow = Pick<ProgressRow, 'content_id' | 'position_seconds' | 'duration_seconds' | 'completed' | 'updated_at'>;

export interface HistoryRow {
  id: string; kind: string; content_id: string; title: string | null; subtitle: string | null; artwork_url: string | null;
  event_type: string; position_seconds: number | null; duration_seconds: number | null; listened_at: Date;
}

export interface ContentLabels { title: string | null; subtitle: string | null; artworkUrl: string | null }

export interface LibraryRepository {
  listFavorites(userId: string): Promise<FavoriteRow[]>;
  listProgress(userId: string): Promise<ProgressRow[]>;
  /** Inserts or refreshes the labels of a favorite; the original `created_at` is kept. */
  upsertFavorite(input: { userId: string; kind: LibraryContentKind; contentId: string } & ContentLabels): Promise<FavoriteRow>;
  deleteFavorite(input: { userId: string; kind: LibraryContentKind; contentId: string }): Promise<number>;
  upsertProgress(input: {
    userId: string; episodeId: string; positionSeconds: number; durationSeconds: number; completed: boolean; now: Date;
  } & ContentLabels): Promise<SavedProgressRow>;
  listHistory(userId: string, limit: number): Promise<HistoryRow[]>;
  createHistoryEntry(input: {
    userId: string; kind: LibraryContentKind; contentId: string; eventType: ListeningEventType;
    positionSeconds: number | null; durationSeconds: number | null;
  } & ContentLabels): Promise<{ id: string; listened_at: Date }>;
  clearHistory(userId: string): Promise<number>;
}
