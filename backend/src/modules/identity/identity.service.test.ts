import { describe, expect, it, vi } from 'vitest';
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import type { IdentityUserRecord, NewIdentityUser, UserRepository } from './ports/user.repository.js';
import { IdentityService } from './identity.service.js';
import { systemClock } from '../../core/infra/system-clock.js';
import { cryptoIdGenerator } from '../../core/infra/crypto-id-generator.js';

const user: IdentityUserRecord = {
  id: '2f3c19ca-a537-4d71-923e-1a386284dc10',
  email: 'orcu@tedu.edu.tr',
  displayName: 'Orçun',
  passwordHash: null,
  role: 'user',
  isGuest: false,
  avatarUrl: null,
  rankScore: 0,
  totalSongsAdded: 0,
  totalUpvotesReceived: 0,
  lastSuperVoteAt: null,
  preferredLanguage: null,
};

const legalAcceptance = {
  terms_accepted: true,
  privacy_acknowledged: true,
  terms_version: '2026-08-22',
  privacy_version: '2026-08-22',
};

function createRepository(overrides: Partial<UserRepository> = {}) {
  return {
    findByEmail: vi.fn().mockResolvedValue(null),
    findByLoginIdentifier: vi.fn().mockResolvedValue({ ...user }),
    findById: vi.fn().mockResolvedValue({ ...user }),
    create: vi.fn(async (input: NewIdentityUser) => ({ ...user, email: input.email, displayName: input.displayName, passwordHash: input.passwordHash })),
    createRefreshToken: vi.fn().mockResolvedValue(undefined),
    updatePasswordHash: vi.fn().mockResolvedValue(undefined),
    updateLoginMetadata: vi.fn().mockResolvedValue(undefined),
    findMonthlyRankScore: vi.fn().mockResolvedValue(0),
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

describe('IdentityService password storage', () => {
  it('creates new accounts with Argon2id hashes', async () => {
    const repository = createRepository();
    const service = new IdentityService(repository, 'a'.repeat(32), 'b'.repeat(32), 'radiotedu-api', 'radiotedu-client', false, systemClock, cryptoIdGenerator);

    await service.register({ ...legalAcceptance, email: 'orcu@tedu.edu.tr', password: 'A-secure-password-123', display_name: 'Orçun' });

    const input = vi.mocked(repository.create).mock.calls[0]?.[0];
    expect(input?.passwordHash).toMatch(/^\$argon2id\$/);
    await expect(argon2.verify(input!.passwordHash!, 'A-secure-password-123')).resolves.toBe(true);
  });

  it('rehashes a verified legacy bcrypt password to Argon2id on login', async () => {
    const legacyHash = await bcrypt.hash('A-secure-password-123', 10);
    const repository = createRepository({
      findByLoginIdentifier: vi.fn().mockResolvedValue({ ...user, passwordHash: legacyHash }),
    });
    const service = new IdentityService(repository, 'a'.repeat(32), 'b'.repeat(32), 'radiotedu-api', 'radiotedu-client', false, systemClock, cryptoIdGenerator);

    await service.login({ email: user.email, password: 'A-secure-password-123' });

    const nextHash = vi.mocked(repository.updatePasswordHash).mock.calls[0]?.[1];
    expect(nextHash).toMatch(/^\$argon2id\$/);
    await expect(argon2.verify(nextHash!, 'A-secure-password-123')).resolves.toBe(true);
  });
});

describe('IdentityService refresh tokens', () => {
  // In-memory refresh-token table so rotation, reuse detection and logout run end to end.
  async function createSessionStore() {
    const rows: { id: string; userId: string; tokenHash: string; expiresAt: Date }[] = [];
    let current = new Date('2026-11-02T10:00:00.000Z');
    const clock = { now: () => new Date(current) };
    const advance = (seconds: number) => { current = new Date(current.getTime() + seconds * 1000); };
    const passwordHash = await argon2.hash('A-secure-password-123');
    const repository = createRepository({
      findByLoginIdentifier: vi.fn().mockResolvedValue({ ...user, passwordHash }),
      createRefreshToken: vi.fn(async (input) => { rows.push({ id: cryptoIdGenerator.generate(), ...input }); }),
      findActiveRefreshTokens: vi.fn(async (userId: string, now: Date) => rows.filter((row) => row.userId === userId && row.expiresAt > now)),
      rotateRefreshToken: vi.fn(async (tokenId: string, _userId: string, next) => {
        const index = rows.findIndex((row) => row.id === tokenId);
        if (index < 0) return false;
        rows.splice(index, 1);
        rows.push({ id: cryptoIdGenerator.generate(), ...next });
        return true;
      }),
      deleteRefreshToken: vi.fn(async (tokenId: string) => { rows.splice(rows.findIndex((row) => row.id === tokenId), 1); }),
      deleteAllRefreshTokens: vi.fn(async () => { rows.length = 0; }),
    });
    const service = new IdentityService(repository, 'a'.repeat(32), 'b'.repeat(32), 'radiotedu-api', 'radiotedu-client', false, clock, cryptoIdGenerator);
    const login = async () => (await service.login({ email: user.email, password: 'A-secure-password-123' })).refresh_token!;
    return { service, rows, advance, login };
  }

  it('does not store bcrypt hashes, whose 72-byte limit made all of a user\'s tokens interchangeable', async () => {
    const { rows, login } = await createSessionStore();
    await login();
    expect(rows[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('keeps a logged-out token from refreshing while another session of the same user is active', async () => {
    const { service, advance, login } = await createSessionStore();
    const phone = await login();
    advance(5);
    await login();

    await service.logout(phone);
    await expect(service.refresh(phone)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('rejects a rotated refresh token on reuse', async () => {
    const { service, advance, login } = await createSessionStore();
    const first = await login();
    advance(5);
    await login();
    advance(5);

    const rotated = await service.refresh(first);
    expect(rotated.refresh_token).toBeTruthy();
    await expect(service.refresh(first)).rejects.toMatchObject({ statusCode: 401 });
  });
});
