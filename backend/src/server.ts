import { createApp } from './app.js';
import { createCompositionRoot } from './composition-root.js';
import { logger } from './core/logging/logger.js';
import { attachJukeboxSocketServer } from './modules/jukebox/infra/socket-io-server.js';

const composition = createCompositionRoot();
const app = createApp(composition.apiRouter, composition.environment, composition.readinessCheck);
const server = app.listen(composition.environment.PORT, () => {
  logger.info({ port: composition.environment.PORT }, 'Backend server listening');
  composition.startBackgroundTasks();
});
const socketServer = attachJukeboxSocketServer(server, composition.environment, composition.jukeboxService, composition.socketEvents);

let isShuttingDown = false;

function shutdown(signal: NodeJS.Signals) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info({ signal }, 'Shutting down backend server');

  // Socket.IO first: it disconnects the open WebSockets and then closes the HTTP server, which would
  // otherwise wait for those long-lived connections and never call back.
  socketServer.close((serverError) => {
    void composition.stopBackgroundTasks()
      .then(() => Promise.all([composition.prisma.$disconnect(), composition.jobs.close()]))
      .then(() => {
        if (serverError) {
          logger.error({ err: serverError }, 'HTTP server shutdown failed');
          process.exitCode = 1;
        }
      })
      .catch((disconnectError: unknown) => {
        logger.error({ err: disconnectError }, 'Database shutdown failed');
        process.exitCode = 1;
      });
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
