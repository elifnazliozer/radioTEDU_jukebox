import { describe, expect, it } from 'vitest';
import { getDefaultPodcastFeeds, parseConfiguredPodcastFeeds, radioTeduDefaultPodcastFeeds } from './default-podcast-feeds.js';

describe('default podcast feeds', () => {
  it('provides the known RadioTEDU RSS feeds when no override is configured', () => {
    expect(getDefaultPodcastFeeds(undefined)).toEqual(radioTeduDefaultPodcastFeeds);
    expect(getDefaultPodcastFeeds('not-a-url')).toEqual(radioTeduDefaultPodcastFeeds);
    expect(radioTeduDefaultPodcastFeeds.map((feed) => feed.feedUrl)).toEqual([
      'https://anchor.fm/s/1115478bc/podcast/rss',
      'https://anchor.fm/s/fb73f70c/podcast/rss',
      'https://anchor.fm/s/101050774/podcast/rss',
    ]);
  });

  it('parses JSON and comma-separated feed overrides and removes duplicates', () => {
    expect(parseConfiguredPodcastFeeds(JSON.stringify([
      'https://a.example.org/rss',
      { name: 'Named', feedUrl: 'https://b.example.org/rss' },
      { title: ' ', feed_url: 'https://c.example.org/rss' },
      { title: 'Dup', feed_url: 'https://a.example.org/rss' },
      { title: 'Bad', feed_url: 'ftp://d.example.org/rss' },
      null,
    ]))).toEqual([
      { title: 'Podcast Feed 1', feedUrl: 'https://a.example.org/rss' },
      { title: 'Named', feedUrl: 'https://b.example.org/rss' },
      { title: 'Podcast Feed 3', feedUrl: 'https://c.example.org/rss' },
    ]);
    expect(parseConfiguredPodcastFeeds(' https://a.example.org/rss , invalid, http://b.example.org/rss')).toEqual([
      { title: 'Podcast Feed 1', feedUrl: 'https://a.example.org/rss' },
      { title: 'Podcast Feed 3', feedUrl: 'http://b.example.org/rss' },
    ]);
  });

  it('throws on malformed JSON so the scheduler can log the misconfiguration', () => {
    expect(() => parseConfiguredPodcastFeeds('[oops')).toThrow();
  });
});
