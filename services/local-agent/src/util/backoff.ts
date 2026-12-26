export interface BackoffOptions {
  baseMs?: number;
  maxMs?: number;
  maxAttempts?: number;
  sleep?: (ms: number) => Promise<void>;
}

export function backoffDelay(attempt: number, baseMs = 1000, maxMs = 30_000): number {
  return Math.min(maxMs, baseMs * 2 ** attempt);
}

/** Runs `fn` until it returns true or the attempts run out, waiting with exponential backoff between tries. */
export async function retryWithBackoff(
  fn: (attempt: number) => Promise<boolean>,
  opts: BackoffOptions & { shouldStop?: () => boolean } = {},
): Promise<boolean> {
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const max = opts.maxAttempts ?? 6;
  for (let attempt = 0; attempt < max; attempt++) {
    if (opts.shouldStop?.()) return false;
    if (await fn(attempt).catch(() => false)) return true;
    if (attempt < max - 1) await sleep(backoffDelay(attempt, opts.baseMs, opts.maxMs));
  }
  return false;
}
