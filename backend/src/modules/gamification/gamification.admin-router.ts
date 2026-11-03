import { Router } from 'express';
import type { GamificationService } from './gamification.service.js';
import { createGamificationController } from './gamification.controller.js';

// Mounted behind the central admin router, which supplies authentication, the ADMIN role guard,
// the admin rate limit and audit logging.
export function createGamificationAdminRouter(service: GamificationService) {
  const router = Router();
  const controller = createGamificationController(service);
  router.post('/qr-rewards/:rewardId/token', controller.issueQrToken);
  return router;
}
