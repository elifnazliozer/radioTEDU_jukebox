import { describe, expect, it, vi } from 'vitest';
import type { IdentityUserRecord, NewIdentityUser, UserRepository } from './ports/user.repository.js';
import { IdentityService } from './identity.service.js';
import { registerRequestSchema } from './identity.schema.js';
import { resolveAuthCookiePaths } from './identity.controller.js';
import { toCurrentUserProfileDto } from './identity.dto.js';
import { getIstanbulMonthRange, getIstanbulYearMonth } from './istanbul-calendar.js';
import { cryptoIdGenerator } from '../../core/infra/crypto-id-generator.js';

const user: IdentityUserRecord = {
  id: '2f3c19ca-a537-4d71-923e-1a386284dc10',
  email: 'student@gmail.com',
  displayName: 'Student',
  passwordHash: null,
  role: 'user',
  isGuest: false,
  avatarUrl: null,
  rankScore: 12,
  totalSongsAdded: 3,
  totalUpvotesReceived: 4,
  lastSuperVoteAt: null,
  preferredLanguage: null,
};

// The clock sits just after midnight on 1 April in Istanbul, still March in UTC.
const clock = { now: () => new Date('2026-03-31T21:30:00.000Z') };

function createRepository(overrides: Partial<UserRepository> = {}) {
  return {
    findByEmail: vi.fn().mockResolvedValue(null),
    findByLoginIdentifier: vi.fn().mockResolvedValue(null),
    findById: vi.fn().mockResolvedValue({ ...user }),
    findMonthlyRankScore: vi.fn().mockResolvedValue(7),
    create: vi.fn(async (input: NewIdentityUser) => ({ ...user, email: input.email, displayName: input.displayName })),
    createRefreshToken: vi.fn().mockResolvedValue(undefined),
    updatePasswordHash: vi.fn().mockResolvedValue(undefined),
    updateLoginMetadata: vi.fn().mockResolvedValue(undefined),
    findActiveRefreshTokens: vi.fn().mockResolvedValue([]),
    rotateRefreshToken: vi.fn().mockResolvedValue(true),
    deleteRefreshToken: vi.fn().mockResolvedValue(undefined),
    deleteAllRefreshTokens: vi.fn().mockResolvedValue(undefined),
    isLoginLocked: vi.fn().mockResolvedValue(false),
    recordLoginFailure: vi.fn().mockResolvedValue(false),
    clearLoginFailures: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  } as unknown as UserRepository;
}

function createService(repository: UserRepository) {
  return new IdentityService(repository, 'a'.repeat(32), 'b'.repeat(32), 'radiotedu-api', 'radiotedu-client', false, clock, cryptoIdGenerator);
}

const nativePayload = {
  email: 'student@gmail.com',
  password: 'A-secure-password-123',
  display_name: ' Student ',
  preferred_language: 'en' as const,
  age: 18,
  terms_accepted: true,
  privacy_acknowledged: true,
  terms_version: '2026-08-22',
  privacy_version: '2026-08-22',
};

describe('IdentityService registration legal acceptance', () => {
  it('accepts the native Gmail payload and records the registration legal acceptance', async () => {
    const repository = createRepository();
    const session = await createService(repository).register(registerRequestSchema.parse(nativePayload), { userAgent: 'vitest', ip: '::ffff:10.0.0.5' });

    const input = vi.mocked(repository.create).mock.calls[0]?.[0];
    expect(input).toEqual(expect.objectContaining({
      email: 'student@gmail.com', displayName: 'Student', role: 'user', userAgent: 'vitest', lastIp: '::ffff:10.0.0.5', preferredLanguage: 'en',
    }));
    expect(input?.legalAcceptance).toEqual({ termsVersion: '2026-08-22', privacyVersion: '2026-08-22', age18Confirmed: true, channel: 'mobile' });
    expect(session.refresh_token).toEqual(expect.any(String));
  });

  it('records a null age confirmation for TEDU addresses, which need no age', async () => {
    const repository = createRepository();
    await createService(repository).register(registerRequestSchema.parse({ ...nativePayload, age: undefined, email: 'student@tedu.edu.tr' }));

    expect(vi.mocked(repository.create).mock.calls[0]?.[0].legalAcceptance?.age18Confirmed).toBeNull();
  });

  it.each([
    ['without legal fields (the current mobile payload)', { email: 'student@gmail.com', password: 'A-secure-password-123', display_name: 'Student' }],
    ['without the privacy acknowledgement', { ...nativePayload, privacy_acknowledged: false }],
    ['with an unknown legal version pair', { ...nativePayload, privacy_version: '2026-08-11' }],
  ])('rejects registration %s', async (_label, payload) => {
    const repository = createRepository();
    await expect(createService(repository).register(registerRequestSchema.parse(payload)))
      .rejects.toMatchObject({ statusCode: 400, message: 'You must accept the Terms of Use and acknowledge the Privacy Notice' });
    expect(repository.findByEmail).not.toHaveBeenCalled();
    expect(repository.create).not.toHaveBeenCalled();
  });

  it.each([
    ['under 18', { ...nativePayload, age: 17 }],
    ['without an age', { ...nativePayload, age: undefined }],
  ])('rejects non-TEDU registrations %s', async (_label, payload) => {
    const repository = createRepository();
    await expect(createService(repository).register(registerRequestSchema.parse(payload)))
      .rejects.toMatchObject({ statusCode: 400, message: 'You must be at least 18 years old to register with a non-TEDU email address' });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('accepts a numeric-string age as the legacy schema did', () => {
    expect(registerRequestSchema.parse({ ...nativePayload, age: '21' }).age).toBe(21);
  });

  it('keeps the 10 character minimum for new passwords', () => {
    expect(registerRequestSchema.safeParse({ ...nativePayload, password: '123456789' }).success).toBe(false);
  });

  it('answers a duplicate email with the generic REGISTRATION_UNAVAILABLE error', async () => {
    const repository = createRepository({ findByEmail: vi.fn().mockResolvedValue({ ...user }) });
    await expect(createService(repository).register(registerRequestSchema.parse(nativePayload)))
      .rejects.toMatchObject({ statusCode: 400, code: 'REGISTRATION_UNAVAILABLE' });
  });
});

describe('IdentityService sessions', () => {
  it('refuses to refresh a guest token with GUEST_SESSION_EXPIRED', async () => {
    const repository = createRepository();
    const service = createService(repository);
    // Guests never get refresh tokens, so forge one with the refresh secret to exercise the guard.
    const { createHmac } = await import('node:crypto');
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(clock.now().getTime() / 1000);
    const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ id: user.id, role: 'guest', iss: 'radiotedu-api', aud: 'radiotedu-refresh', iat: now, exp: now + 60 })}`;
    const token = `${body}.${createHmac('sha256', 'b'.repeat(32)).update(body).digest('base64url')}`;

    await expect(service.refresh(token)).rejects.toMatchObject({ statusCode: 401, code: 'GUEST_SESSION_EXPIRED' });
    expect(repository.deleteAllRefreshTokens).toHaveBeenCalledWith(user.id);
  });

  it('reports a lockout with the legacy message and code', async () => {
    const repository = createRepository({ isLoginLocked: vi.fn().mockResolvedValue(true) });
    await expect(createService(repository).login({ email: 'student@gmail.com', password: 'x' }))
      .rejects.toMatchObject({ statusCode: 429, code: 'LOGIN_TEMPORARILY_LOCKED', message: 'Invalid credentials' });
  });

  it('returns /auth/me as a flat profile with the Istanbul-month rank score', async () => {
    const repository = createRepository();
    const profile = await createService(repository).getCurrentUserProfile(user.id);

    expect(repository.findMonthlyRankScore).toHaveBeenCalledWith(user.id, '2026-04');
    expect(toCurrentUserProfileDto(profile.user, profile.monthlyRankScore)).toEqual(expect.objectContaining({
      id: user.id, email: user.email, display_name: 'Student', rank_score: 12, monthly_rank_score: 7, total_songs_added: 3, role: 'user',
    }));
  });
});

describe('IdentityService login metadata', () => {
  it('records the cleaned forwarded IP and user agent after a successful login', async () => {
    const argon2 = (await import('argon2')).default;
    const passwordHash = await argon2.hash('A-secure-password-123', { type: argon2.argon2id });
    const repository = createRepository({ findByLoginIdentifier: vi.fn().mockResolvedValue({ ...user, passwordHash }) });
    await createService(repository).login({ email: user.email, password: 'A-secure-password-123' }, { userAgent: 'vitest', forwardedIp: '::ffff:203.0.113.7' });

    expect(repository.updateLoginMetadata).toHaveBeenCalledWith(user.id, { lastIp: '203.0.113.7', userAgent: 'vitest' });
  });

  it('returns the stored preferred language on session users', async () => {
    const { toIdentityUserDto } = await import('./identity.dto.js');
    expect(toIdentityUserDto({ ...user, preferredLanguage: 'tr' }).preferred_language).toBe('tr');
  });
});

describe('identity helpers', () => {
  it('scopes the access cookie to the public base path so Socket.IO receives it', () => {
    expect(resolveAuthCookiePaths('')).toEqual({ access: '/', refresh: '/api/v1/auth' });
    expect(resolveAuthCookiePaths('/jukebox')).toEqual({ access: '/jukebox', refresh: '/jukebox/api/v1/auth' });
  });

  it('computes Istanbul month keys and bounds', () => {
    expect(getIstanbulYearMonth(clock.now())).toBe('2026-04');
    expect(getIstanbulMonthRange('2026-04')).toEqual({
      start: new Date('2026-03-31T21:00:00.000Z'),
      end: new Date('2026-04-30T21:00:00.000Z'),
    });
  });
});
