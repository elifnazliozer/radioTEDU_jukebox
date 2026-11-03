export interface RadioScheduleItem {
  [key: string]: unknown;
}

export interface RadioHistoryItem {
  title: string;
  artist: string | null;
  cover_url: string | null;
  played_at: Date;
}

export interface RadioRepository {
  listActiveSchedule(): Promise<RadioScheduleItem[]>;
  listRecentHistory(channelId: string, since: Date): Promise<RadioHistoryItem[]>;
}

export interface RadioHistoryEntry {
  channelId: string;
  title: string;
  artist: string | null;
  coverUrl: string | null;
  playedAt: Date;
}

export interface RadioHistoryRepository {
  findLatestEntry(channelId: string): Promise<{ title: string; artist: string | null } | null>;
  insertEntry(entry: RadioHistoryEntry): Promise<void>;
  deleteEntriesBefore(cutoff: Date): Promise<number>;
}
