import type { SpotifyTrack } from '../../integrations/spotify/ports/spotify-catalog.port.js';
import type { LyricsLookupOutcome, LyricsProvider, LyricsStatusProvider } from '../../integrations/spotify/ports/lyrics-provider.port.js';
import type { CatalogModerationSnapshot, CatalogRepository, ContentFilterSettings } from '../ports/catalog.repository.js';
import { CatalogBlocklistPolicy, CatalogKeywordPolicy, SpotifyExplicitPolicy } from './moderation-policy.js';
import { checkProfanityText } from './profanity.js';
import type { LyricsProfanityClassifier } from './laya-classifier.js';

export interface ContentFilterDecision {
  allowed: boolean;
  reason?: string;
}

const FILTER_CONCURRENCY = 6;
const LYRICS_PREFETCH_CONCURRENCY = 4;

export async function mapWithConcurrency<T, R>(items: T[], limit: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapper(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Legacy content pipeline: explicit flag, blocklist and (refactor addition) title/artist keywords run
 * instantly; the lyrics profanity check and the obscure-track popularity gate run only when requested,
 * because each lyrics lookup is a network call.
 */
export class CatalogContentFilter {
  private readonly explicit = new SpotifyExplicitPolicy();
  private readonly blocklist = new CatalogBlocklistPolicy();
  private readonly keywords = new CatalogKeywordPolicy();

  constructor(
    private readonly repository: Pick<CatalogRepository, 'loadModerationSnapshot' | 'loadContentFilterSettings'>,
    private readonly lyrics?: LyricsProvider,
    private readonly classifier?: LyricsProfanityClassifier,
  ) {}

  async evaluate(tracks: SpotifyTrack[], options: { includeLyrics: boolean }): Promise<ContentFilterDecision[]> {
    if (!tracks.length) return [];
    const snapshot = await this.repository.loadModerationSnapshot();
    const settings = options.includeLyrics && this.lyrics ? await this.repository.loadContentFilterSettings() : null;
    return mapWithConcurrency(tracks, FILTER_CONCURRENCY, async (track) => {
      const instant = this.instantDecision(track, snapshot);
      if (!instant.allowed || !settings) return instant;
      return this.lyricsDecision(track, settings, snapshot.blockedKeywords);
    });
  }

  /** Warms the lyrics cache for search results so the queue-time lyrics check resolves quickly. */
  prefetchLyrics(tracks: SpotifyTrack[]) {
    const lyrics = this.lyrics;
    if (!lyrics) return Promise.resolve();
    return mapWithConcurrency(tracks, LYRICS_PREFETCH_CONCURRENCY, async (track) => {
      try { await lyrics.getLyrics({ title: track.title, artist: track.artist }); } catch { /* The queue-time check fetches again. */ }
    }).then(() => undefined);
  }

  private instantDecision(track: SpotifyTrack, snapshot: CatalogModerationSnapshot): ContentFilterDecision {
    if (!this.explicit.isAllowed(track)) return { allowed: false, reason: 'Track is marked as explicit by Spotify' };
    if (!this.blocklist.isAllowed(track, snapshot)) return { allowed: false, reason: 'Track or artist is on the blocklist' };
    if (!this.keywords.isAllowed(track, snapshot)) return { allowed: false, reason: 'Şarkı adı veya sanatçı yasaklı kelime içerdiği için engellendi' };
    return { allowed: true };
  }

  private async lyricsDecision(track: SpotifyTrack, settings: ContentFilterSettings, keywords: string[]): Promise<ContentFilterDecision> {
    if (!settings.lyrics_filter_enabled) return { allowed: true };
    let outage: boolean;
    try {
      const outcome = await this.lookupLyrics(track);
      const lyrics = outcome.lyrics;
      outage = outcome.unavailable;
      if (lyrics && (lyrics.plainLyrics || lyrics.lines.length > 0)) {
        const text = lyrics.plainLyrics || lyrics.lines.map((line) => line.text).join('\n');
        // The keyword filter is exact, so a hit blocks without asking the model.
        const check = checkProfanityText(text, keywords);
        if (check.isProfane) {
          // The reason is shown to every user, so it must not repeat the profane word that matched.
          return { allowed: false, reason: 'Şarkı sözlerinde uygunsuz/küfürlü içerik tespit edildi' };
        }
        // The model catches songs that are vulgar overall without a listed word. If it is down or
        // times out the keyword result above stands, so the filter never fails open because of it.
        const verdict = await this.classifier?.classify(text.split(/\r?\n/));
        if (verdict?.blocked) {
          const percent = Math.round(verdict.ratio * 100);
          return { allowed: false, reason: `Şarkı sözlerinin %${percent}'i yapay zekâ modeli tarafından uygunsuz bulundu (${verdict.flagged}/${verdict.total} bölüm)` };
        }
        return { allowed: true };
      }
    } catch { outage = true; }
    // Without lyrics nothing can be checked, so such a song is not played. This also covers a lyrics
    // service outage (the filter never fails open); only a lookup that really found nothing is cached.
    if (settings.block_unverified_obscure_tracks) {
      return {
        allowed: false,
        reason: outage
          ? 'Şarkı sözleri servisine ulaşılamadığı için şarkı doğrulanamadı, lütfen biraz sonra tekrar deneyin'
          : 'Şarkının sözleri bulunamadığı için eklenemedi',
      };
    }
    return { allowed: true };
  }

  /** Uses the outage flag when the provider has one, so "no lyrics" and "lyrics service down" can be told apart. */
  private async lookupLyrics(track: SpotifyTrack): Promise<LyricsLookupOutcome> {
    const provider = this.lyrics as LyricsProvider & Partial<Pick<LyricsStatusProvider, 'getLyricsWithStatus'>>;
    const lookup = { title: track.title, artist: track.artist };
    if (typeof provider.getLyricsWithStatus === 'function') return provider.getLyricsWithStatus(lookup);
    return { lyrics: await provider.getLyrics(lookup), unavailable: false };
  }
}
