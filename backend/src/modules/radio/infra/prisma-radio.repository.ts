import type { PrismaClient } from '../../../../generated/prisma/client.js';
import type { RadioHistoryEntry, RadioHistoryItem, RadioHistoryRepository, RadioRepository, RadioScheduleItem } from '../ports/radio.repository.js';

const pad = (value: number, length = 2) => String(value).padStart(length, '0');

// Prisma maps TIME columns to a 1970-01-01 UTC Date; render them the way pg returns TIME ("HH:MM:SS[.fff]").
export function formatTimeOfDay(value: Date) {
  const base = `${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())}`;
  const ms = value.getUTCMilliseconds();
  return ms ? `${base}.${pad(ms, 3).replace(/0+$/, '')}` : base;
}

export class PrismaRadioRepository implements RadioRepository, RadioHistoryRepository {
  constructor(private readonly client: PrismaClient) {}

  async listActiveSchedule() {
    const rows = await this.client.radioSchedule.findMany({
      where: { isActive: true },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    });
    return rows.map((row): RadioScheduleItem => ({
      id: row.id,
      day_of_week: row.dayOfWeek,
      start_time: formatTimeOfDay(row.startTime),
      end_time: formatTimeOfDay(row.endTime),
      show_name: row.showName,
      dj_name: row.djName,
      description: row.description,
      is_live: row.isLive,
      is_active: row.isActive,
      created_at: row.createdAt,
    }));
  }

  async listRecentHistory(channelId: string, since: Date) {
    const rows = await this.client.songHistory.findMany({
      where: { channelId, playedAt: { gt: since } },
      orderBy: { playedAt: 'desc' },
      take: 100,
      select: { title: true, artist: true, coverUrl: true, playedAt: true },
    });
    return rows.map((row): RadioHistoryItem => ({
      title: row.title,
      artist: row.artist,
      cover_url: row.coverUrl,
      played_at: row.playedAt,
    }));
  }

  findLatestEntry(channelId: string) {
    return this.client.songHistory.findFirst({ where: { channelId }, orderBy: { playedAt: 'desc' }, select: { title: true, artist: true } });
  }

  async insertEntry(entry: RadioHistoryEntry) {
    await this.client.songHistory.create({ data: entry });
  }

  async deleteEntriesBefore(cutoff: Date) {
    const result = await this.client.songHistory.deleteMany({ where: { playedAt: { lt: cutoff } } });
    return result.count;
  }
}
