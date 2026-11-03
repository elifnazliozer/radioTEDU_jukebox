import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { QrRewardTokenSigner, QrRewardTokenVerification } from '../ports/qr-reward-token.port.js';

type QrRewardTokenPayload = { reward_id: string; expires_at: number; nonce: string };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Same wire format and key derivation as the legacy `services/qrRewardTokens.ts`, so tokens
// printed by either backend verify on the other while they share the secret.
export class HmacQrRewardTokenSigner implements QrRewardTokenSigner {
  private readonly key: Buffer;

  constructor(secret: string) {
    if (!secret) throw new Error('QR reward signing key is not configured');
    this.key = createHmac('sha256', secret).update('radiotedu:qr-reward:v1').digest();
  }

  private signature(payload: string) {
    return createHmac('sha256', this.key).update(payload).digest('base64url');
  }

  create(rewardId: string, expiresAtSeconds: number) {
    const payload: QrRewardTokenPayload = {
      reward_id: rewardId,
      expires_at: expiresAtSeconds,
      nonce: randomBytes(16).toString('hex'),
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${encoded}.${this.signature(encoded)}`;
  }

  verify(token: string, nowSeconds: number): QrRewardTokenVerification {
    try {
      const [encoded, suppliedSignature, ...rest] = token.split('.');
      if (!encoded || !suppliedSignature || rest.length) return { valid: false, reason: 'invalid' };
      const expected = Buffer.from(this.signature(encoded), 'base64url');
      const supplied = Buffer.from(suppliedSignature, 'base64url');
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return { valid: false, reason: 'invalid' };

      const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<QrRewardTokenPayload>;
      if (typeof payload.reward_id !== 'string' || !UUID_PATTERN.test(payload.reward_id)
        || !Number.isSafeInteger(payload.expires_at) || typeof payload.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(payload.nonce)) {
        return { valid: false, reason: 'invalid' };
      }
      if ((payload.expires_at as number) <= nowSeconds) return { valid: false, reason: 'expired' };
      return { valid: true, rewardId: payload.reward_id };
    } catch {
      return { valid: false, reason: 'invalid' };
    }
  }
}
