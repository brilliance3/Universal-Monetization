import type { TcDataLike, TcfWindow } from '@brilliance/monetization-adapter-tcf';

type Listener = (data: unknown, success: boolean) => void;

/**
 * A CMP stand-in implementing the parts of IAB TCF v2.2 `__tcfapi` the adapter uses:
 * `addEventListener` (calls back immediately with the current TCData, then on every change)
 * and `removeEventListener`.
 */
export class FakeCmp {
  readonly listeners = new Map<number, Listener>();
  readonly calls: string[] = [];
  private nextId = 1;
  current: TcDataLike;
  /** When set, `__tcfapi` throws. */
  throwOnCall = false;
  /** When set, callbacks report `success: false`. */
  failCallbacks = false;

  constructor(initial: TcDataLike) {
    this.current = initial;
  }

  readonly api = (command: string, version: number, callback: Listener, parameter?: unknown): void => {
    this.calls.push(`${command}:${version}`);
    if (this.throwOnCall) throw new Error('cmp broke');
    if (command === 'addEventListener') {
      const id = this.nextId++;
      this.listeners.set(id, callback);
      callback(this.failCallbacks ? null : { ...this.current, listenerId: id }, !this.failCallbacks);
    } else if (command === 'removeEventListener') {
      callback(this.listeners.delete(parameter as number), true);
    } else {
      callback(null, false);
    }
  };

  /** The CMP changes state (e.g. the user acts on the form). */
  emit(data: TcDataLike): void {
    this.current = data;
    for (const [id, l] of this.listeners) l({ ...data, listenerId: id }, true);
  }

  window(): TcfWindow {
    return { __tcfapi: this.api };
  }
}

const ALL = (ids: number[]): Record<string, boolean> => Object.fromEntries(ids.map((i) => [String(i), true]));

/** TCData where the user accepted everything Google needs, personalisation included. */
export function acceptAll(o: Partial<TcDataLike> = {}): TcDataLike {
  return {
    tcString: 'CPfake', gdprApplies: true, eventStatus: 'useractioncomplete', cmpStatus: 'loaded',
    purpose: { consents: ALL([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), legitimateInterests: {} },
    vendor: { consents: { '755': true }, legitimateInterests: {} },
    ...o,
  };
}

/** TCData where the user rejected everything. */
export function rejectAll(o: Partial<TcDataLike> = {}): TcDataLike {
  return {
    tcString: 'CPrejected', gdprApplies: true, eventStatus: 'useractioncomplete', cmpStatus: 'loaded',
    purpose: { consents: {}, legitimateInterests: {} }, vendor: { consents: {}, legitimateInterests: {} },
    ...o,
  };
}
