import { describe, expect, it } from 'vitest';
import { selectSocketUserAccessToken } from './socket';

describe('selectSocketUserAccessToken', () => {
    const cookie = 'theme=dark; rtj_access=user-cookie-token; other=1';

    it('lets kiosk credentials win over a shared localhost user cookie', () => {
        expect(selectSocketUserAccessToken({ deviceId: 'device-1', devicePassword: 'kiosk-secret' }, cookie)).toBe('');
    });

    it('uses the user cookie for controller sockets without kiosk credentials', () => {
        expect(selectSocketUserAccessToken({}, cookie)).toBe('user-cookie-token');
        expect(selectSocketUserAccessToken({ deviceId: 'device-1', devicePassword: '' }, cookie)).toBe('user-cookie-token');
    });

    it('prefers an explicit auth token over everything else', () => {
        expect(selectSocketUserAccessToken({ token: 'explicit', deviceId: 'device-1', devicePassword: 'x' }, cookie)).toBe('explicit');
    });

    it('returns an empty token when nothing is supplied', () => {
        expect(selectSocketUserAccessToken({}, undefined)).toBe('');
    });
});
