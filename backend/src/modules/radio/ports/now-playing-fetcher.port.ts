// Returns the metadata document: parsed JSON when the body is JSON, otherwise the raw text.
export interface NowPlayingFetcher {
  fetchMetadata(url: string): Promise<unknown>;
}
