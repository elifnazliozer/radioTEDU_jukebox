export type QrRewardTokenVerification =
  | { valid: true; rewardId: string }
  | { valid: false; reason: 'invalid' | 'expired' };

export interface QrRewardTokenSigner {
  /** Issues a signed, single-reward token that expires at `expiresAtSeconds` (Unix seconds). */
  create(rewardId: string, expiresAtSeconds: number): string;
  verify(token: string, nowSeconds: number): QrRewardTokenVerification;
}
