export interface DefaultPodcastFeed {
  title: string;
  feedUrl: string;
}

// Built-in RadioTEDU feeds, used when DEFAULT_PODCAST_FEEDS is unset or yields no valid feed.
export const radioTeduDefaultPodcastFeeds: readonly DefaultPodcastFeed[] = [
  { title: 'Keske Biri Bana Soyleseydi', feedUrl: 'https://anchor.fm/s/1115478bc/podcast/rss' },
  { title: 'Hemen Bi Sey Soyle', feedUrl: 'https://anchor.fm/s/fb73f70c/podcast/rss' },
  { title: 'Zit Kutuplar', feedUrl: 'https://anchor.fm/s/101050774/podcast/rss' },
];

function normalizeFeedUrl(value: unknown) {
  if (typeof value !== 'string') return null;
  const feedUrl = value.trim();
  return /^https?:\/\//i.test(feedUrl) ? feedUrl : null;
}

function normalizeFeedTitle(value: unknown, fallback: string) {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function uniqueFeeds(feeds: readonly DefaultPodcastFeed[]) {
  const seen = new Set<string>();
  return feeds.filter((feed) => {
    if (seen.has(feed.feedUrl)) return false;
    seen.add(feed.feedUrl);
    return true;
  });
}

// Accepts a JSON array (URL strings or { title|name, feed_url|feedUrl } objects) or a comma-separated
// URL list. Invalid JSON throws, so the scheduler logs it and skips that sync like legacy did.
export function parseConfiguredPodcastFeeds(rawConfig: string | null | undefined): DefaultPodcastFeed[] {
  const raw = rawConfig?.trim();
  if (!raw) return [];

  if (raw.startsWith('[')) {
    const parsed = JSON.parse(raw) as unknown[];
    return uniqueFeeds(parsed
      .map((entry, index) => {
        const fallbackTitle = `Podcast Feed ${index + 1}`;
        if (typeof entry === 'string') {
          const feedUrl = normalizeFeedUrl(entry);
          return feedUrl ? { title: fallbackTitle, feedUrl } : null;
        }
        if (!entry || typeof entry !== 'object') return null;
        const row = entry as Record<string, unknown>;
        const feedUrl = normalizeFeedUrl(row.feed_url ?? row.feedUrl);
        return feedUrl ? { title: normalizeFeedTitle(row.title ?? row.name, fallbackTitle), feedUrl } : null;
      })
      .filter((feed): feed is DefaultPodcastFeed => feed !== null));
  }

  return uniqueFeeds(raw
    .split(',')
    .map((entry, index) => {
      const feedUrl = normalizeFeedUrl(entry);
      return feedUrl ? { title: `Podcast Feed ${index + 1}`, feedUrl } : null;
    })
    .filter((feed): feed is DefaultPodcastFeed => feed !== null));
}

export function getDefaultPodcastFeeds(rawConfig: string | null | undefined) {
  const configuredFeeds = parseConfiguredPodcastFeeds(rawConfig);
  return configuredFeeds.length > 0 ? configuredFeeds : [...radioTeduDefaultPodcastFeeds];
}
