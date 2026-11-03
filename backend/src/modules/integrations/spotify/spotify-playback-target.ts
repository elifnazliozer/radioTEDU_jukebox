type SpotifyConnectDeviceCandidate = { id?: string | null; name?: string | null; is_active?: boolean | null };

/**
 * Legacy `chooseSpotifyAutoDiscoveryDevice`: picks a Spotify Connect device when the kiosk
 * has no registered playback target. The kiosk's own Web Playback SDK player (named after
 * the kiosk) wins over whatever happens to be active, so playback is not hijacked onto
 * someone's personal app.
 */
export function chooseSpotifyAutoDiscoveryDevice<T extends SpotifyConnectDeviceCandidate>(
  devices: T[],
  kiosk: { name?: string | null; deviceCode?: string | null } = {},
): T | undefined {
  const kioskPlayerNames = [kiosk.name, kiosk.deviceCode ? `RadioTEDU ${kiosk.deviceCode}` : null]
    .filter((name): name is string => Boolean(name?.trim()))
    .map((name) => name.trim().toLowerCase());
  const kioskPlayer = devices.find((device) => device.name && kioskPlayerNames.includes(device.name.trim().toLowerCase()));
  return kioskPlayer
    || devices.find((device) => device.is_active)
    || devices.find((device) => device.name?.toUpperCase().startsWith('WIN-'))
    || devices[0];
}
