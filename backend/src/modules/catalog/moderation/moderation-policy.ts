import type { SpotifyTrack } from '../../integrations/spotify/ports/spotify-catalog.port.js';
import type { CatalogModerationSnapshot } from '../ports/catalog.repository.js';
import { normalizeProfanityText } from './profanity.js';

export interface ModerationPolicy {
  isAllowed(track: SpotifyTrack, snapshot: CatalogModerationSnapshot): boolean;
}

export class SpotifyExplicitPolicy implements ModerationPolicy {
  isAllowed(track: SpotifyTrack) {
    return !track.explicit;
  }
}

export class CatalogBlocklistPolicy implements ModerationPolicy {
  isAllowed(track: SpotifyTrack, snapshot: CatalogModerationSnapshot) {
    return !snapshot.blockedSpotifyIds.has(track.spotify_id)
      && !snapshot.blockedArtistIds.has(track.artist_id)
      && !snapshot.blockedArtistNames.has(track.artist.trim().toLocaleLowerCase('tr-TR'));
  }
}

export class CatalogKeywordPolicy implements ModerationPolicy {
  isAllowed(track: SpotifyTrack, snapshot: CatalogModerationSnapshot) {
    // Whole-word matching on normalized text, so a keyword such as "aq" does not block "Aquarius".
    // Normalized text only holds [a-z0-9 ], so space padding gives word boundaries.
    const text = ` ${normalizeProfanityText(`${track.title} ${track.artist}`)} `;
    return !snapshot.blockedKeywords.some((keyword) => {
      const word = normalizeProfanityText(keyword);
      return Boolean(word) && text.includes(` ${word} `);
    });
  }
}
