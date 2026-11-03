import { describe, expect, it } from 'vitest';
import { parseNowPlayingPayload, parseRadioHistorySources } from './radio-history.parser.js';

describe('radio history source configuration', () => {
  it('keeps complete { channelId, metadataUrl } entries and ignores the rest', () => {
    const raw = JSON.stringify([
      { channelId: ' main ', metadataUrl: ' https://stream.example.org/status-json.xsl ' },
      { channelId: 'missing-url' },
      { metadataUrl: 'https://stream.example.org/other' },
      null,
    ]);
    expect(parseRadioHistorySources(raw)).toEqual([{ channelId: 'main', metadataUrl: 'https://stream.example.org/status-json.xsl' }]);
  });

  it('treats unset or non-array values as no sources and invalid JSON as a misconfiguration', () => {
    expect(parseRadioHistorySources(undefined)).toEqual([]);
    expect(parseRadioHistorySources('  ')).toEqual([]);
    expect(parseRadioHistorySources('{"channelId":"x"}')).toEqual([]);
    expect(parseRadioHistorySources('[not json')).toBeNull();
  });
});

describe('now-playing payload parsing', () => {
  it('splits ICY "Artist - Title" strings', () => {
    expect(parseNowPlayingPayload(' Daft Punk - One More Time ')).toEqual({ artist: 'Daft Punk', title: 'One More Time' });
    expect(parseNowPlayingPayload('Station ID')).toEqual({ title: 'Station ID' });
    expect(parseNowPlayingPayload('   ')).toBeNull();
  });

  it('reads the first Icecast status-json source', () => {
    const payload = { icestats: { source: [{ title: 'Song A', artist: 'Artist A' }, { title: 'Song B' }] } };
    expect(parseNowPlayingPayload(payload)).toEqual({ title: 'Song A', artist: 'Artist A', coverUrl: null });
  });

  it('reads common now-playing JSON shapes', () => {
    expect(parseNowPlayingPayload({ now_playing: { song: { title: 'T', artist: 'A', art: 'https://img.example.org/a.jpg' } } }))
      .toEqual({ title: 'T', artist: 'A', coverUrl: 'https://img.example.org/a.jpg' });
    expect(parseNowPlayingPayload({ current: { track: 'Track', artist_name: 'Band' } })).toEqual({ title: 'Track', artist: 'Band', coverUrl: null });
    expect(parseNowPlayingPayload({ streamTitle: 'Live show' })).toEqual({ title: 'Live show', artist: null, coverUrl: null });
  });

  it('returns null when no title can be found', () => {
    expect(parseNowPlayingPayload(null)).toBeNull();
    expect(parseNowPlayingPayload(42)).toBeNull();
    expect(parseNowPlayingPayload({ now_playing: { song: { artist: 'Only artist' } } })).toBeNull();
  });
});
