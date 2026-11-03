import { describe, expect, it, vi } from 'vitest';
import type { NowPlayingFetcher } from './ports/now-playing-fetcher.port.js';
import type { RadioHistoryRepository } from './ports/radio.repository.js';
import { RadioHistoryService } from './radio-history.service.js';
import { RadioService } from './radio.service.js';

const now = new Date('2026-11-02T12:00:00.000Z');
const clock = { now: () => now };

function createRepository(latest: { title: string; artist: string | null } | null = null) {
  return {
    findLatestEntry: vi.fn().mockResolvedValue(latest),
    insertEntry: vi.fn().mockResolvedValue(undefined),
    deleteEntriesBefore: vi.fn().mockResolvedValue(3),
  } satisfies RadioHistoryRepository;
}

describe('RadioHistoryService', () => {
  it('records a new now-playing entry with normalised fields', async () => {
    const repository = createRepository({ title: 'Previous', artist: 'Someone' });
    const service = new RadioHistoryService(repository, { fetchMetadata: vi.fn() }, clock);

    await expect(service.recordNowPlaying('main', { title: '  Song  ', artist: ' ', coverUrl: ' https://img/a.jpg ' })).resolves.toBe(true);
    expect(repository.insertEntry).toHaveBeenCalledWith({ channelId: 'main', title: 'Song', artist: null, coverUrl: 'https://img/a.jpg', playedAt: now });
  });

  it('skips the insert when the latest entry has the same title and artist', async () => {
    const repository = createRepository({ title: 'Song', artist: 'Artist' });
    const service = new RadioHistoryService(repository, { fetchMetadata: vi.fn() }, clock);

    await expect(service.recordNowPlaying('main', { title: 'Song', artist: 'Artist' })).resolves.toBe(false);
    await expect(service.recordNowPlaying('main', { title: '' })).resolves.toBe(false);
    expect(repository.insertEntry).not.toHaveBeenCalled();
  });

  it('deletes history older than 24 hours', async () => {
    const repository = createRepository();
    const service = new RadioHistoryService(repository, { fetchMetadata: vi.fn() }, clock);

    await expect(service.cleanupOldHistory()).resolves.toBe(3);
    expect(repository.deleteEntriesBefore).toHaveBeenCalledWith(new Date('2026-11-01T12:00:00.000Z'));
  });

  it('polls a source and records the parsed metadata', async () => {
    const repository = createRepository();
    const fetcher: NowPlayingFetcher = { fetchMetadata: vi.fn().mockResolvedValue('Artist - Title') };
    const service = new RadioHistoryService(repository, fetcher, clock);

    await expect(service.pollSource({ channelId: 'main', metadataUrl: 'http://icecast:8000/status-json.xsl' })).resolves.toBe(true);
    expect(fetcher.fetchMetadata).toHaveBeenCalledWith('http://icecast:8000/status-json.xsl');
    expect(repository.insertEntry).toHaveBeenCalledWith(expect.objectContaining({ title: 'Title', artist: 'Artist' }));
  });
});

describe('RadioService history', () => {
  it('reads the last 15 minutes of history relative to the clock', async () => {
    const repository = { listActiveSchedule: vi.fn(), listRecentHistory: vi.fn().mockResolvedValue([]) };
    const service = new RadioService(repository, 'https://stream.example.org/live', clock);

    await expect(service.getHistory('main')).resolves.toEqual([]);
    expect(repository.listRecentHistory).toHaveBeenCalledWith('main', new Date('2026-11-02T11:45:00.000Z'));
  });
});
