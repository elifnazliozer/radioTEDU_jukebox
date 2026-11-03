export interface IdentityUserRecord {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string | null;
  role: string;
  isGuest: boolean;
  avatarUrl: string | null;
  rankScore: number;
  totalSongsAdded: number;
  totalUpvotesReceived: number;
  lastSuperVoteAt: Date | null;
  preferredLanguage: string | null;
}

export interface LegalAcceptanceInput {
  termsVersion: string;
  privacyVersion: string;
  /** `null` for TEDU addresses, which are exempt from the age confirmation. */
  age18Confirmed: boolean | null;
  channel: string;
}

export interface NewIdentityUser {
  email: string;
  displayName: string;
  passwordHash: string | null;
  role?: string;
  isGuest?: boolean;
  userAgent?: string | null;
  lastIp?: string | null;
  preferredLanguage?: string | null;
  /** Recorded atomically with the account as the `registration` legal acceptance event. */
  legalAcceptance?: LegalAcceptanceInput;
}

export interface NewRefreshToken {
  userId: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface RefreshTokenRecord {
  id: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface UserReader {
  findByEmail(email: string): Promise<IdentityUserRecord | null>;
  findByLoginIdentifier(identifier: string): Promise<IdentityUserRecord | null>;
  findById(id: string): Promise<IdentityUserRecord | null>;
  findMonthlyRankScore(userId: string, yearMonth: string): Promise<number>;
}

export interface UserWriter {
  create(input: NewIdentityUser): Promise<IdentityUserRecord>;
  createRefreshToken(input: NewRefreshToken): Promise<void>;
  updatePasswordHash(userId: string, passwordHash: string): Promise<void>;
  updateLoginMetadata(userId: string, metadata: { lastIp: string | null; userAgent: string | null }): Promise<void>;
  findActiveRefreshTokens(userId: string, now: Date): Promise<RefreshTokenRecord[]>;
  rotateRefreshToken(tokenId: string, userId: string, nextToken: NewRefreshToken): Promise<boolean>;
  deleteRefreshToken(tokenId: string, userId: string): Promise<void>;
  deleteAllRefreshTokens(userId: string): Promise<void>;
  isLoginLocked(identifierHash: string, now: Date): Promise<boolean>;
  recordLoginFailure(identifierHash: string, now: Date): Promise<boolean>;
  clearLoginFailures(identifierHash: string): Promise<void>;
}

export interface UserRepository extends UserReader, UserWriter {}
