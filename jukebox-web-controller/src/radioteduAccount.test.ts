import { describe, expect, it } from 'vitest';
import { buildAccountUrl, resolveAccountPageUrl } from './radioteduAccount';

describe('RadioTEDU account links', () => {
  it('opens the sign-in tab and returns to the controller on the same site', () => {
    const url = new URL(buildAccountUrl({
      accountPageUrl: '/profilim/',
      mode: 'giris',
      currentUrl: 'https://radiotedu.com/jukebox/controller/?code=KOLEJ',
    }));
    expect(url.origin + url.pathname).toBe('https://radiotedu.com/profilim/');
    expect(url.searchParams.get('hesap')).toBe('giris');
    expect(url.searchParams.get('return_to')).toBe('/jukebox/controller/?code=KOLEJ&hesap_donus=1');
  });

  it('opens the sign-up tab', () => {
    const url = new URL(buildAccountUrl({ accountPageUrl: '/profilim/', mode: 'kayit', currentUrl: 'https://radiotedu.com/jukebox/controller/' }));
    expect(url.searchParams.get('hesap')).toBe('kayit');
  });

  it('does not send a return path to another origin (local development)', () => {
    const url = new URL(buildAccountUrl({ accountPageUrl: 'https://radiotedu.com/profilim/', mode: 'giris', currentUrl: 'http://localhost:5173/' }));
    expect(url.origin).toBe('https://radiotedu.com');
    expect(url.searchParams.has('return_to')).toBe(false);
  });

  it('uses the configured page, or the site page by environment', () => {
    expect(resolveAccountPageUrl(' https://staging.radiotedu.com/profilim/ ', false)).toBe('https://staging.radiotedu.com/profilim/');
    expect(resolveAccountPageUrl(undefined, false)).toBe('/profilim/');
    expect(resolveAccountPageUrl('', true)).toBe('https://radiotedu.com/profilim/');
  });
});
