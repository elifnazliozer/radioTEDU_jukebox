import { ConflictError, NotFoundError, ValidationError } from '../../core/errors/app-error.js';
import type { Clock } from '../../core/ports/clock.port.js';
import { uniqueFeeds, type DefaultPodcastFeed } from './default-podcast-feeds.js';
import type { FeedFetcher } from './ports/feed-fetcher.port.js';
import type { PodcastFeedsRepository } from './ports/podcast-feeds.repository.js';
import type { TaskLogger } from './ports/task-logger.port.js';
import { normalizeFeedUrl } from './podcast-feed-policy.js';

type SyncResult = { feed_id: string; status: 'synced'; processed: number; upserted: number; skipped: number } | { feed_id: string; status: 'failed' };

export class PodcastFeedsService {
  constructor(
    private readonly repository: PodcastFeedsRepository,
    private readonly fetcher: FeedFetcher,
    private readonly clock: Clock,
    private readonly logger?: TaskLogger,
  ) {}

  list() { return this.repository.listAll(); }

  async create(input: { title: string; feedUrl: string; userId: string | null }) {
    const title = input.title.trim();
    if (!title) throw new ValidationError('title is required');
    const feedUrl = normalizeFeedUrl(input.feedUrl);
    try { return await this.repository.create({ title, feedUrl, createdBy: input.userId }); }
    catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') throw new ConflictError('Podcast feed URL already exists');
      throw error;
    }
  }

  async assertExists(feedId: string) {
    const feed = await this.repository.findById(feedId);
    if (!feed) throw new NotFoundError('Podcast feed not found');
    return feed;
  }

  async delete(feedId: string) {
    const removed = await this.repository.deleteById(feedId);
    if (!removed) throw new NotFoundError('Podcast feed not found');
  }

  // Like legacy, inactive feeds are still synchronised; only the public episode list hides them.
  async sync(feedId: string) {
    const feed = await this.repository.findForSync(feedId);
    if (!feed) throw new NotFoundError('Podcast feed not found');
    try {
      const episodes = await this.fetcher.fetchEpisodes(feed.feed_url);
      const result = await this.repository.saveEpisodes(feed.id, episodes);
      await this.repository.markSyncSuccess(feed.id, this.clock.now());
      return { feed_id: feed.id, status: 'synced' as const, ...result };
    } catch (error) {
      const safeMessage = error instanceof Error ? error.message.slice(0, 1000) : 'Podcast feed sync failed';
      await this.repository.markSyncFailure(feed.id, safeMessage, this.clock.now()).catch(() => undefined);
      throw new Error('Podcast feed synchronization failed', { cause: error });
    }
  }

  // Body of the `podcast-feed-sync` job (legacy runPodcastFeedSyncJob): per-feed failures are
  // reported in the result instead of failing the job, and progress is reported after each feed.
  async runSyncJob(feedId?: string, updateProgress?: (progress: number) => Promise<void>) {
    const feeds = feedId ? [await this.repository.findForSync(feedId)].filter((feed) => feed !== null) : await this.repository.listAll();
    const results: SyncResult[] = [];
    let failed = 0;
    for (let index = 0; index < feeds.length; index += 1) {
      const feed = feeds[index]!;
      try { results.push(await this.sync(feed.id)); }
      catch (error) {
        failed += 1;
        this.logger?.error({ err: error, feedId: feed.id }, 'Podcast feed sync job failed');
        results.push({ feed_id: feed.id, status: 'failed' });
      }
      if (updateProgress) await updateProgress(Math.round(((index + 1) / feeds.length) * 100));
    }
    return { results, succeeded: results.length - failed, failed, total: results.length };
  }

  syncAll(updateProgress?: (progress: number) => Promise<void>) {
    return this.runSyncJob(undefined, updateProgress);
  }

  // Upserts the configured default feeds and reactivates any that were disabled.
  async seedDefaultFeeds(feeds: readonly DefaultPodcastFeed[]) {
    for (const feed of uniqueFeeds(feeds)) await this.repository.upsertDefaultFeed(feed, this.clock.now());
  }
}
