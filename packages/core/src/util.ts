export class TimeoutError extends Error {
  constructor(label: string) {
    super(`${label} timed out`);
    this.name = 'TimeoutError';
  }
}

/** Reject after `ms`. The underlying promise keeps running; its outcome is ignored. */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(label)), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e: unknown) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); },
    );
  });
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function defaultOnline(): boolean {
  const nav = (globalThis as { navigator?: { onLine?: boolean } }).navigator;
  return typeof nav?.onLine === 'boolean' ? nav.onLine : true;
}

/** Run an app callback; its errors must never break the ad flow. */
export function safeCall<T>(fn: ((arg: T) => void) | undefined, arg: T): void {
  if (!fn) return;
  try { fn(arg); } catch { /* app callback error is the app's concern */ }
}

export async function safeAsync<T>(fn: ((arg: T) => void | Promise<void>) | undefined, arg: T): Promise<void> {
  if (!fn) return;
  try { await fn(arg); } catch { /* app callback error is the app's concern */ }
}

/** Follow browser online/offline events where available. Returns a cleanup function. */
export function watchConnectivity(onChange: (online: boolean) => void): () => void {
  const w = globalThis as { addEventListener?: (t: string, l: () => void) => void; removeEventListener?: (t: string, l: () => void) => void };
  if (typeof w.addEventListener !== 'function') return () => undefined;
  const on = () => onChange(true);
  const off = () => onChange(false);
  w.addEventListener('online', on);
  w.addEventListener('offline', off);
  return () => { w.removeEventListener?.('online', on); w.removeEventListener?.('offline', off); };
}
