import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { Environment } from '../../core/config/env.js';
import { cryptoIdGenerator } from '../../core/infra/crypto-id-generator.js';
import { systemClock } from '../../core/infra/system-clock.js';
import type { Clock } from '../../core/ports/clock.port.js';
import type { IdGenerator } from '../../core/ports/id-generator.port.js';
import { createGamificationAdminRouter } from './gamification.admin-router.js';
import { createGamificationRouter } from './gamification.router.js';
import { GamificationService } from './gamification.service.js';
import { HmacQrRewardTokenSigner } from './infra/hmac-qr-reward-token.signer.js';
import { PrismaGamificationRepository } from './infra/prisma-gamification.repository.js';

export function createGamificationModule(
  client: PrismaClient,
  environment: Environment,
  clock: Clock = systemClock,
  ids: IdGenerator = cryptoIdGenerator,
) {
  const repository = new PrismaGamificationRepository(client);
  // Legacy falls back to the access-token secret when no dedicated QR signing secret is configured.
  const tokens = new HmacQrRewardTokenSigner(environment.QR_REWARD_SIGNING_SECRET ?? environment.JWT_SECRET);
  const service = new GamificationService(repository, tokens, clock, ids);
  return {
    router: createGamificationRouter(service, environment),
    adminRouter: createGamificationAdminRouter(service),
    service,
  };
}
