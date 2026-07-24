import { createApp } from './app';
import { buildContainer } from './composition-root';
import { startBilling } from './observability/scheduler';
import { env } from './config/env';
import { logger } from './shared/logging/logger';

const container = buildContainer();

createApp(container).listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'server_started');
  // Timers live with the process, not with the app, so tests that mount the
  // app never spawn a background billing loop.
  startBilling(container);
});
