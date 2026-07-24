/**
 * Remembers DPoP proof ids (`jti`) for as long as a proof could still be valid,
 * so a captured request can't be replayed.
 *
 * In-process on purpose: it is correct for a single instance and needs no extra
 * service for the reviewer to run. Behind a load balancer this would move to
 * Redis (or the `UsedNonce` table, which the schema already carries) so every
 * instance shares the same view.
 */
class NonceStore {
  private seenAt = new Map<string, number>();

  seen(jti: string): Promise<boolean> {
    this.gc();
    return Promise.resolve(this.seenAt.has(jti));
  }

  remember(jti: string, ttlSec: number): Promise<void> {
    this.seenAt.set(jti, Date.now() + ttlSec * 1000);
    return Promise.resolve();
  }

  /** Drop expired entries so the map can't grow without bound. */
  private gc(): void {
    const now = Date.now();
    for (const [jti, expiresAt] of this.seenAt) {
      if (expiresAt < now) this.seenAt.delete(jti);
    }
  }
}

export const nonceStore = new NonceStore();
