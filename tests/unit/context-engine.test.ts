import { describe, expect, it, vi } from 'vitest';
import { APP_CONTEXTS } from '@brilliance/monetization-config-schema';
import { ContextTracker, categorize, isAppContext, isHardBlockedContext, isNaturalBreak, normalizeContext } from '@brilliance/monetization-context-engine';
import { createManualClock } from '@brilliance/monetization-adapter-mock';

describe('context model', () => {
  it('normalises unknown values to "unknown"', () => {
    expect(normalizeContext('home')).toBe('home');
    for (const v of ['nope', '', null, undefined, 42, {}]) expect(normalizeContext(v)).toBe('unknown');
    expect(isAppContext('gameplay')).toBe(true);
  });

  it('categorises every context', () => {
    for (const c of APP_CONTEXTS) expect(['active', 'transition', 'sensitive', 'inactive', 'unknown']).toContain(categorize(c));
    expect(categorize('gameplay')).toBe('active');
    expect(categorize('payment_active')).toBe('sensitive');
    expect(isNaturalBreak('game_completed')).toBe(true);
    expect(isNaturalBreak('app_start')).toBe(false);
    expect(isNaturalBreak('gameplay')).toBe(false);
    expect(isHardBlockedContext('screen_mirroring')).toBe(true);
    expect(isHardBlockedContext('home')).toBe(false);
  });
});

describe('ContextTracker', () => {
  it('tracks transitions, history and listeners', () => {
    const clock = createManualClock();
    const t = new ContextTracker(clock, 60_000, 2);
    const seen: string[] = [];
    const off = t.onChange((x) => seen.push(`${x.from}>${x.to}`));
    t.onChange(() => { throw new Error('listener errors are swallowed'); });
    expect(t.context).toBe('app_start');
    expect(t.set('home')).not.toBeNull();
    expect(t.set('home')).toBeNull();
    clock.advance(5000);
    expect(t.timeInContextMs).toBe(5000);
    t.set('gameplay');
    t.set('bogus');
    expect(t.context).toBe('unknown');
    expect(seen).toEqual(['app_start>home', 'home>gameplay', 'gameplay>unknown']);
    expect(t.getHistory()).toHaveLength(2);
    off();
    t.set('home');
    expect(seen).toHaveLength(3);
  });

  it('credits foreground time with a per-gap cap, never in background or on rollback', () => {
    const clock = createManualClock();
    const t = new ContextTracker(clock, 60_000);
    clock.advance(30_000);
    expect(t.tick()).toBe(30_000);
    clock.advance(10 * 60_000);
    expect(t.tick()).toBe(60_000); // capped
    t.set('background');
    clock.advance(30_000);
    expect(t.tick()).toBe(0);
    t.set('home');
    clock.advance(-1000);
    expect(t.tick()).toBe(0);
    clock.advance(2000);
    expect(t.drainForegroundMs()).toBeGreaterThan(0);
    expect(t.drainForegroundMs()).toBe(0);
  });

  it('defaults to the system clock', () => {
    vi.useFakeTimers();
    const t = new ContextTracker();
    vi.advanceTimersByTime(1000);
    expect(t.tick()).toBe(1000);
    vi.useRealTimers();
  });
});
