import type { Clock } from '../../core/ports/clock.port.js';
import type { NowPlayingFetcher } from './ports/now-playing-fetcher.port.js';
import type { RadioHistoryRepository } from './ports/radio.repository.js';
import { normalizeText, parseNowPlayingPayload, type NowPlayingInput, type RadioHistorySource } from './radio-history.parser.js';

export const radioHistoryRetentionMs = 24 * 60 * 60 * 1000;

export class RadioHistoryService {
  constructor(
    private readonly repository: RadioHistoryRepository,
    private readonly fetcher: NowPlayingFetcher,
    private readonly clock: Clock,
  ) {}

  // Records the now-playing song unless it repeats the channel's latest entry, so polling does not duplicate rows.
  async recordNowPlaying(channelId: string, input: NowPlayingInput) {
    const title = normalizeText(input.title);
    if (!channelId || !title) return false;
    const artist = input.artist != null ? normalizeText(input.artist) || null : null;
    const coverUrl = input.coverUrl != null ? normalizeText(input.coverUrl) || null : null;

    const previous = await this.repository.findLatestEntry(channelId);
    if (previous && normalizeText(previous.title) === title && (previous.artist ?? null) === artist) return false;

    await this.repository.insertEntry({ channelId, title, artist, coverUrl, playedAt: this.clock.now() });
    return true;
  }

  cleanupOldHistory() {
    return this.repository.deleteEntriesBefore(new Date(this.clock.now().getTime() - radioHistoryRetentionMs));
  }

  async pollSource(source: RadioHistorySource) {
    const nowPlaying = parseNowPlayingPayload(await this.fetcher.fetchMetadata(source.metadataUrl));
    if (!nowPlaying) return false;
    return this.recordNowPlaying(source.channelId, nowPlaying);
  }
}
