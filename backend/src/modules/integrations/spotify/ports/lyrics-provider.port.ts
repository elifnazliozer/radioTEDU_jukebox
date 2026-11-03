export interface LyricsLine { time: number; text: string }
export interface LyricsResult { synced: boolean; lines: LyricsLine[]; plainLyrics: string | null; title: string; artist: string }
export interface LyricsLookup { title: string; artist: string; durationSeconds?: number }
/** `unavailable` means the lyrics source could not be reached (timeout, network error, 5xx), not that the song has no lyrics. */
export interface LyricsLookupOutcome { lyrics: LyricsResult | null; unavailable: boolean }
export interface LyricsProvider { getLyrics(input: LyricsLookup): Promise<LyricsResult | null> }
export interface LyricsStatusProvider extends LyricsProvider { getLyricsWithStatus(input: LyricsLookup): Promise<LyricsLookupOutcome> }
