import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { Environment } from '../../core/config/env.js';
import { systemClock } from '../../core/infra/system-clock.js';
import type { Clock } from '../../core/ports/clock.port.js';
import { PrismaLibraryRepository } from './infra/prisma-library.repository.js';
import { createLibraryRouter } from './library.router.js';
import { LibraryService } from './library.service.js';

export function createLibraryModule(client: PrismaClient, environment: Environment, clock: Clock = systemClock) {
  const repository = new PrismaLibraryRepository(client);
  const service = new LibraryService(repository, clock);
  return { router: createLibraryRouter(service, environment), service };
}
