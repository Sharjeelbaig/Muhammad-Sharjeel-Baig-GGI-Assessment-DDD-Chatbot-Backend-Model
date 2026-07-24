import { Container } from '../composition-root';
import { logger } from '../shared/logging/logger';

/**
 * Drives the billing cycle on a timer.
 *
 * Started from `server.ts` rather than `app.ts` on purpose: integration tests
 * mount the app directly, and they should not spawn background timers that
 * outlive the test run.
 */
export function startBilling(container: Container, intervalMs = 60_000): NodeJS.Timeout {
  const timer = setInterval(() => {
    void container.runBillingCycle.execute().catch((err: unknown) => {
      // Swallow after logging — one bad cycle must not kill the loop.
      logger.error({ err }, 'billing_cycle_failed');
    });
  }, intervalMs);

  timer.unref(); // never hold the process open just for billing
  return timer;
}
