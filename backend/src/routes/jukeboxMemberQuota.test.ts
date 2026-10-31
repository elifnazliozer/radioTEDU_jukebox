import { describe, expect, it, vi } from 'vitest';
import {
    MEMBER_SONG_QUOTA_LIMIT,
    getMemberSongQuotaBlock,
    recordMemberSongQuotaUse,
} from './jukebox';

const HOUR = 60 * 60 * 1000;

describe('jukebox member 6-hour song quota', () => {
    it('allows a member with no quota window yet', async () => {
        const query = vi.fn().mockResolvedValue({ rows: [] });

        await expect(getMemberSongQuotaBlock({ dbClient: { query }, userId: 'user-1' })).resolves.toBeNull();
        expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM member_song_quota_windows'), ['user-1']);
    });

    it('allows the fifth add inside the window', async () => {
        const now = new Date('2026-10-26T12:00:00.000Z');
        const query = vi.fn().mockResolvedValue({
            rows: [{ window_started_at: new Date(now.getTime() - 2 * HOUR), songs_added: MEMBER_SONG_QUOTA_LIMIT - 1 }],
        });

        await expect(getMemberSongQuotaBlock({ dbClient: { query }, userId: 'user-1', now })).resolves.toBeNull();
    });

    it('blocks the sixth add and reports when the window resets', async () => {
        const now = new Date('2026-10-26T12:00:00.000Z');
        const windowStart = new Date(now.getTime() - 2 * HOUR);
        const query = vi.fn().mockResolvedValue({
            rows: [{ window_started_at: windowStart, songs_added: MEMBER_SONG_QUOTA_LIMIT }],
        });

        await expect(getMemberSongQuotaBlock({ dbClient: { query }, userId: 'user-1', now })).resolves.toEqual({
            resetsAt: new Date(windowStart.getTime() + 6 * HOUR),
        });
    });

    it('gives all five adds back once the 6 hours have passed', async () => {
        const now = new Date('2026-10-26T12:00:00.000Z');
        const query = vi.fn().mockResolvedValue({
            rows: [{ window_started_at: new Date(now.getTime() - 6 * HOUR), songs_added: MEMBER_SONG_QUOTA_LIMIT }],
        });

        await expect(getMemberSongQuotaBlock({ dbClient: { query }, userId: 'user-1', now })).resolves.toBeNull();
    });

    it('records an add, restarting the window when the previous one has ended', async () => {
        const now = new Date('2026-10-26T12:00:00.000Z');
        const query = vi.fn().mockResolvedValue({ rows: [] });

        await recordMemberSongQuotaUse({ dbClient: { query }, userId: 'user-1', now });

        const [sql, params] = query.mock.calls[0];
        expect(sql).toContain('INSERT INTO member_song_quota_windows');
        expect(sql).toContain('ON CONFLICT (user_id)');
        expect(sql).toContain('THEN 1 ELSE member_song_quota_windows.songs_added + 1');
        expect(params).toEqual(['user-1', now, new Date(now.getTime() - 6 * HOUR)]);
    });
});
