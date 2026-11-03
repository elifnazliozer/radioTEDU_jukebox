import { describe, expect, it } from 'vitest';
import { HmacQrRewardTokenSigner } from './hmac-qr-reward-token.signer.js';

const rewardId = '00000000-0000-4000-8000-000000000001';

describe('HmacQrRewardTokenSigner', () => {
  const signer = new HmacQrRewardTokenSigner('a'.repeat(32));

  it('round-trips a token until it expires', () => {
    const token = signer.create(rewardId, 1_000);
    expect(signer.verify(token, 999)).toEqual({ valid: true, rewardId });
    expect(signer.verify(token, 1_000)).toEqual({ valid: false, reason: 'expired' });
  });

  it('rejects tampered, foreign and malformed tokens', () => {
    const token = signer.create(rewardId, 1_000);
    const [payload, signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ reward_id: rewardId, expires_at: 9_999, nonce: '0'.repeat(32) })).toString('base64url');
    expect(signer.verify(`${forged}.${signature}`, 0)).toEqual({ valid: false, reason: 'invalid' });
    expect(new HmacQrRewardTokenSigner('b'.repeat(32)).verify(token, 0)).toEqual({ valid: false, reason: 'invalid' });
    expect(signer.verify(`${payload}`, 0)).toEqual({ valid: false, reason: 'invalid' });
    expect(signer.verify(`${token}.extra`, 0)).toEqual({ valid: false, reason: 'invalid' });
  });
});
