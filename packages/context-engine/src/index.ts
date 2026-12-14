import {
  APP_CONTEXTS,
  HARD_BLOCKED_CONTEXTS,
  type AppContext,
  type Clock,
  systemClock,
} from '@brilliance/monetization-config-schema';

const CONTEXT_SET = new Set<string>(APP_CONTEXTS);

export function isAppContext(value: unknown): value is AppContext {
  return typeof value === 'string' && CONTEXT_SET.has(value);
}

/** Map any input to a valid context. Unknown strings become `unknown` (never ad-safe for forced formats). */
export function normalizeContext(value: unknown): AppContext {
  return isAppContext(value) ? value : 'unknown';
}

export type ContextCategory = 'active' | 'transition' | 'sensitive' | 'inactive' | 'unknown';

const CATEGORY: Readonly<Record<AppContext, ContextCategory>> = {
  app_start: 'transition',
  home: 'transition',
  idle: 'transition',
  gameplay: 'active',
  game_paused: 'active',
  game_completed: 'transition',
  game_failed: 'transition',
  level_completed: 'transition',
  multiplayer_active: 'active',
  multiplayer_completed: 'transition',
  screen_mirroring: 'sensitive',
  content_browsing: 'transition',
  content_completed: 'transition',
  editor_active: 'active',
  learning_active: 'active',
  learning_completed: 'transition',
  ai_processing: 'active',
  payment_active: 'sensitive',
  authentication: 'sensitive',
  background: 'inactive',
  unknown: 'unknown',
};

/**
 * Coarse category of a context:
 * - `active`: the user is in the middle of something (play, editing, learning, waiting on AI)
 * - `transition`: a natural break (results screen, home, content end)
 * - `sensitive`: payments, sign-in, screen mirroring — never interrupt
 * - `inactive`: app is backgrounded
 */
export function categorize(context: AppContext): ContextCategory {
  return CATEGORY[context];
}

/** True if a context is a natural break where a forced ad *could* be considered (subject to config). */
export function isNaturalBreak(context: AppContext): boolean {
  return CATEGORY[context] === 'transition' && context !== 'app_start';
}

export function isHardBlockedContext(context: AppContext): boolean {
  return HARD_BLOCKED_CONTEXTS.has(context);
}

export interface ContextTransition {
  from: AppContext;
  to: AppContext;
  at: number;
}

export type ContextListener = (transition: ContextTransition) => void;

/**
 * Tracks the current context plus foreground time. Foreground time is accumulated
 * between calls; each gap is capped so an app left open (or a sleeping device) does
 * not instantly satisfy new-user protection.
 */
export class ContextTracker {
  private current: AppContext = 'app_start';
  private enteredAt: number;
  private lastTickAt: number;
  private foregroundMs = 0;
  private readonly listeners = new Set<ContextListener>();
  private readonly history: ContextTransition[] = [];

  constructor(
    private readonly clock: Clock = systemClock,
    /** Max time credited per gap between two observations. */
    private readonly maxCreditPerTickMs = 60_000,
    private readonly historySize = 20,
  ) {
    this.enteredAt = clock.now();
    this.lastTickAt = this.enteredAt;
  }

  get context(): AppContext {
    return this.current;
  }

  /** Time spent in the current context (ms). */
  get timeInContextMs(): number {
    return Math.max(0, this.clock.now() - this.enteredAt);
  }

  /** Credit foreground time since the last observation and return the newly credited ms. */
  tick(): number {
    const now = this.clock.now();
    const delta = now - this.lastTickAt;
    this.lastTickAt = now;
    if (this.current === 'background' || delta <= 0) return 0; // also ignores clock rollback
    const credit = Math.min(delta, this.maxCreditPerTickMs);
    this.foregroundMs += credit;
    return credit;
  }

  /** Drain foreground time accumulated since the last drain. */
  drainForegroundMs(): number {
    this.tick();
    const ms = this.foregroundMs;
    this.foregroundMs = 0;
    return ms;
  }

  set(next: unknown): ContextTransition | null {
    const to = normalizeContext(next);
    this.tick();
    if (to === this.current) return null;
    const transition: ContextTransition = { from: this.current, to, at: this.clock.now() };
    this.current = to;
    this.enteredAt = transition.at;
    this.history.push(transition);
    if (this.history.length > this.historySize) this.history.shift();
    for (const l of this.listeners) {
      try { l(transition); } catch { /* listeners must never break the app */ }
    }
    return transition;
  }

  onChange(listener: ContextListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getHistory(): readonly ContextTransition[] {
    return [...this.history];
  }
}
