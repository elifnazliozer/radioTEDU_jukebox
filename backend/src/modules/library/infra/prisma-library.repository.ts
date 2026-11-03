import type { PrismaClient } from '../../../../generated/prisma/client.js';
import type { ContentLabels, LibraryContentKind, LibraryRepository, ListeningEventType } from '../ports/library.repository.js';

const favoriteSelect = { kind: true, contentId: true, title: true, subtitle: true, artworkUrl: true, createdAt: true } as const;

function toFavoriteRow(row: { kind: string; contentId: string; title: string | null; subtitle: string | null; artworkUrl: string | null; createdAt: Date }) {
  return { kind: row.kind, content_id: row.contentId, title: row.title, subtitle: row.subtitle, artwork_url: row.artworkUrl, created_at: row.createdAt };
}

export class PrismaLibraryRepository implements LibraryRepository {
  constructor(private readonly client: PrismaClient) {}

  async listFavorites(userId: string) {
    const rows = await this.client.userFavorite.findMany({ where: { userId }, select: favoriteSelect, orderBy: { createdAt: 'desc' } });
    return rows.map(toFavoriteRow);
  }

  async listProgress(userId: string) {
    const rows = await this.client.listeningProgress.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' } });
    return rows.map((row) => ({
      content_id: row.episodeId,
      title: row.title,
      subtitle: row.subtitle,
      artwork_url: row.artworkUrl,
      position_seconds: row.positionSeconds,
      duration_seconds: row.durationSeconds,
      completed: row.completed,
      updated_at: row.updatedAt,
    }));
  }

  async upsertFavorite(input: { userId: string; kind: LibraryContentKind; contentId: string } & ContentLabels) {
    const labels = { title: input.title, subtitle: input.subtitle, artworkUrl: input.artworkUrl };
    const row = await this.client.userFavorite.upsert({
      where: { userId_kind_contentId: { userId: input.userId, kind: input.kind, contentId: input.contentId } },
      create: { userId: input.userId, kind: input.kind, contentId: input.contentId, ...labels },
      update: labels,
      select: favoriteSelect,
    });
    return toFavoriteRow(row);
  }

  async deleteFavorite(input: { userId: string; kind: LibraryContentKind; contentId: string }) {
    const result = await this.client.userFavorite.deleteMany({ where: { userId: input.userId, kind: input.kind, contentId: input.contentId } });
    return result.count;
  }

  async upsertProgress(input: {
    userId: string; episodeId: string; positionSeconds: number; durationSeconds: number; completed: boolean; now: Date;
  } & ContentLabels) {
    const data = {
      positionSeconds: input.positionSeconds,
      durationSeconds: input.durationSeconds,
      completed: input.completed,
      title: input.title,
      subtitle: input.subtitle,
      artworkUrl: input.artworkUrl,
      updatedAt: input.now,
    };
    const row = await this.client.listeningProgress.upsert({
      where: { userId_episodeId: { userId: input.userId, episodeId: input.episodeId } },
      create: { userId: input.userId, episodeId: input.episodeId, ...data },
      update: data,
      select: { episodeId: true, positionSeconds: true, durationSeconds: true, completed: true, updatedAt: true },
    });
    return {
      content_id: row.episodeId,
      position_seconds: row.positionSeconds,
      duration_seconds: row.durationSeconds,
      completed: row.completed,
      updated_at: row.updatedAt,
    };
  }

  async listHistory(userId: string, limit: number) {
    const rows = await this.client.listeningHistoryEntry.findMany({ where: { userId }, orderBy: { listenedAt: 'desc' }, take: limit });
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      content_id: row.contentId,
      title: row.title,
      subtitle: row.subtitle,
      artwork_url: row.artworkUrl,
      event_type: row.eventType,
      position_seconds: row.positionSeconds,
      duration_seconds: row.durationSeconds,
      listened_at: row.listenedAt,
    }));
  }

  async createHistoryEntry(input: {
    userId: string; kind: LibraryContentKind; contentId: string; eventType: ListeningEventType;
    positionSeconds: number | null; durationSeconds: number | null;
  } & ContentLabels) {
    const row = await this.client.listeningHistoryEntry.create({
      data: {
        userId: input.userId,
        kind: input.kind,
        contentId: input.contentId,
        title: input.title,
        subtitle: input.subtitle,
        artworkUrl: input.artworkUrl,
        eventType: input.eventType,
        positionSeconds: input.positionSeconds,
        durationSeconds: input.durationSeconds,
      },
      select: { id: true, listenedAt: true },
    });
    return { id: row.id, listened_at: row.listenedAt };
  }

  async clearHistory(userId: string) {
    const result = await this.client.listeningHistoryEntry.deleteMany({ where: { userId } });
    return result.count;
  }
}
