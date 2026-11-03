// Sign-in and sign-up go through the RadioTEDU account screen on radiotedu.com (`/profilim/`),
// which is backed by the same API. `?hesap=giris|kayit` opens the right tab; after signing in the
// site sends the user back to `return_to`, which it only accepts as a same-origin path.
export type AccountMode = 'giris' | 'kayit';

export const ACCOUNT_RETURN_PARAM = 'hesap_donus';

export function buildAccountUrl(input: {
  accountPageUrl: string;
  mode: AccountMode;
  currentUrl: string;
}): string {
  const current = new URL(input.currentUrl);
  const target = new URL(input.accountPageUrl, current.origin);
  target.searchParams.set('hesap', input.mode);
  // Only a same-origin page can bring the user back (production: radiotedu.com/jukebox/...).
  if (target.origin === current.origin) {
    const back = new URL(current.href);
    back.searchParams.set(ACCOUNT_RETURN_PARAM, '1');
    target.searchParams.set('return_to', `${back.pathname}${back.search}`);
  }
  return target.href;
}

export function resolveAccountPageUrl(configured: string | undefined, isDev: boolean): string {
  if (configured?.trim()) return configured.trim();
  // In production the controller is served from radiotedu.com, so the relative page is same-origin.
  return isDev ? 'https://radiotedu.com/profilim/' : '/profilim/';
}
