import { FREQUENCY_LIMITS, REMOTE_KEY_TYPES, parseRemoteValues, remoteValuesFromConfig, type MonetizationConfig, type RemoteKey } from '@brilliance/monetization-config-schema';

/**
 * Experiment proposals (BUM-05). A proposal is a document for the owner: it is never published, never
 * applied and never changes prices. Remote Config values are only compared (dry run and readback).
 */

export type ChangeDirection = 'reduce' | 'expand' | 'neutral';

export interface ProposedChange {
  key: RemoteKey;
  from: string;
  to: string;
  direction: ChangeDirection;
}

export interface ExperimentProposal {
  id: string;
  hypothesis: string;
  primaryMetric: string;
  guardrails: string[];
  stopConditions: string[];
  /** Share of users in the test group (percent). */
  sharePercent: number;
  durationDays: number;
  /** Spend cap for the experiment itself (e.g. lost revenue or paid tooling), in the report currency. 0 = no spend. */
  costCap: number;
  changes: ProposedChange[];
  /** Expansions and any change to a live app always need a person. Never false. */
  requiresOwnerApproval: true;
  applied: false;
  /** For App Publisher's policy check: what the experiment would change in the reviewed build's behaviour. */
  publisherCheck: { formatsTurnedOn: string[]; expandsAdLoad: boolean };
}

export type ExperimentRefusal = { ok: false; reason: string };

/** Keys that must never be experimented on remotely. */
const REFUSED_KEYS: Partial<Record<RemoteKey, string>> = {
  monetization_policy_version: 'the policy contract version is not an experiment',
  new_user_protection_enabled: 'turning off new-user protection is not an experiment bum proposes',
};

const FORMAT_KEYS: Partial<Record<RemoteKey, keyof MonetizationConfig['formats']>> = {
  rewarded_enabled: 'rewarded', interstitial_enabled: 'interstitial', banner_enabled: 'banner', native_ads_enabled: 'native', house_ads_enabled: 'houseAd',
};

/** Higher value = more ads for these numeric keys; lower = more ads for the cooldown/protection keys. */
const MORE_IS_MORE: Partial<Record<RemoteKey, boolean>> = {
  interstitial_max_per_day: true, interstitial_max_per_session: true, rewarded_max_per_day: true,
  interstitial_cooldown_seconds: false, new_user_minimum_sessions: false, new_user_minimum_usage_seconds: false,
};

const LIMIT_FIELD: Partial<Record<RemoteKey, keyof typeof FREQUENCY_LIMITS>> = {
  interstitial_cooldown_seconds: 'interstitialCooldownSeconds', interstitial_max_per_day: 'maxInterstitialPerDay', interstitial_max_per_session: 'maxInterstitialPerSession',
  rewarded_max_per_day: 'maxRewardedPerDay', new_user_minimum_sessions: 'minimumCompletedSessions', new_user_minimum_usage_seconds: 'minimumUsageSeconds',
};

/** Same reading as the SDK's Remote Config parser ('true'/'1', 'false'/'0'). */
const bool = (v: string): boolean | undefined => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : undefined);

function direction(key: RemoteKey, from: string, to: string): ChangeDirection {
  if (from === to) return 'neutral';
  if (key === 'monetization_kill_switch' || key === 'monetization_enabled' || key in FORMAT_KEYS) {
    const a = bool(from);
    const b = bool(to);
    if (a === b) return 'neutral';
    const on = key === 'monetization_kill_switch' ? b === false : b === true;
    return on ? 'expand' : 'reduce';
  }
  if (key === 'monetization_mode') {
    const rank = { minimal: 0, balanced: 1, revenue_priority: 2 } as Record<string, number>;
    return (rank[to] ?? 9) > (rank[from] ?? 9) ? 'expand' : 'reduce';
  }
  const more = MORE_IS_MORE[key];
  if (more === undefined) return 'neutral';
  return (Number(to) > Number(from)) === more ? 'expand' : 'reduce';
}

export interface ExperimentInput {
  id: string;
  hypothesis: string;
  primaryMetric: string;
  sharePercent: number;
  durationDays: number;
  costCap: number;
  set: Record<string, string>;
}

export const DEFAULT_GUARDRAILS = [
  'Day-1 and day-7 retention of the test group not below control by more than 1 percentage point',
  'Crash-free sessions and ad-related complaints/reviews not worse than control',
  'Rewarded completion rate and session length not worse than control',
  'No ad in a protected context (bum audit, device checks DEV-005) and no consent regression',
];

export const DEFAULT_STOPS = [
  'Any guardrail breached at a daily check: stop and roll the Remote Config condition back',
  'Duration reached, or the cost cap reached, whichever comes first',
  'A store or ad-network policy warning',
];

/**
 * Build a proposal. Refuses: unknown keys, values the SDK would reject, keys that are never experimented on,
 * turning on a format the shipped config has off (a hidden feature after review), and test groups over 50 %.
 */
export function proposeExperiment(config: MonetizationConfig, input: ExperimentInput): ExperimentProposal | ExperimentRefusal {
  if (!/^[a-z0-9][a-z0-9_-]{2,40}$/.test(input.id)) return { ok: false, reason: '--id: 3–41 lower-case letters, digits, "_" or "-"' };
  if (!input.hypothesis.trim()) return { ok: false, reason: '--hypothesis is required' };
  if (!input.primaryMetric.trim()) return { ok: false, reason: '--metric is required' };
  if (!(input.sharePercent > 0 && input.sharePercent <= 50)) return { ok: false, reason: '--share must be above 0 and at most 50 (percent of users in the test group)' };
  if (!(Number.isInteger(input.durationDays) && input.durationDays >= 7 && input.durationDays <= 60)) return { ok: false, reason: '--days must be a whole number from 7 to 60 (a full weekly cycle at least)' };
  if (!(input.costCap >= 0)) return { ok: false, reason: '--cost-cap must be 0 or more' };
  const keys = Object.keys(input.set);
  if (keys.length === 0) return { ok: false, reason: 'nothing to test: pass at least one --set key=value' };

  const current = remoteValuesFromConfig(config);
  const next: Record<string, string> = { ...current };
  const changes: ProposedChange[] = [];
  for (const k of keys) {
    if (!(k in REMOTE_KEY_TYPES)) return { ok: false, reason: `unknown Remote Config key "${k}" (prices and subscriptions are store settings, not experiments here)` };
    const key = k as RemoteKey;
    const refused = REFUSED_KEYS[key];
    if (refused) return { ok: false, reason: `${key}: ${refused}` };
    const fmt = FORMAT_KEYS[key];
    if (fmt && bool(input.set[k]!) === true && !config.formats[fmt]) {
      return { ok: false, reason: `${key}: the shipped config has ${fmt} off; turning it on remotely would add a feature after review. Ship it in an app update instead.` };
    }
    if (key === 'monetization_enabled' && bool(input.set[k]!) === true && !config.enabled) return { ok: false, reason: 'monetization_enabled: ads are off in the shipped config; turning them on remotely is not an experiment' };
    const dir = direction(key, current[key], input.set[k]!);
    if ((key === 'new_user_minimum_sessions' || key === 'new_user_minimum_usage_seconds') && dir === 'expand') {
      return { ok: false, reason: `${key}: lowering new-user protection is not an experiment bum proposes` };
    }
    changes.push({ key, from: current[key], to: input.set[k]!, direction: dir });
    next[key] = input.set[k]!;
  }
  const parsed = parseRemoteValues(next);
  if (parsed.errors.length > 0) return { ok: false, reason: parsed.errors.map((e) => e.message).join('; ') };
  // The SDK falls back or clamps at runtime; a proposal must not rely on that.
  for (const c of changes) {
    const field = LIMIT_FIELD[c.key];
    if (!field) continue;
    const { min, max } = FREQUENCY_LIMITS[field];
    const n = Number(c.to);
    if (n < min || n > max) return { ok: false, reason: `${c.key}=${c.to} is outside the safety limits (${min}–${max})` };
  }

  return {
    id: input.id,
    hypothesis: input.hypothesis.trim(),
    primaryMetric: input.primaryMetric.trim(),
    guardrails: DEFAULT_GUARDRAILS,
    stopConditions: DEFAULT_STOPS,
    sharePercent: input.sharePercent,
    durationDays: input.durationDays,
    costCap: input.costCap,
    changes,
    requiresOwnerApproval: true,
    applied: false,
    publisherCheck: { formatsTurnedOn: changes.filter((c) => c.key in FORMAT_KEYS && c.direction === 'expand').map((c) => FORMAT_KEYS[c.key]!), expandsAdLoad: changes.some((c) => c.direction === 'expand') },
  };
}

export interface ReadbackItem {
  key: RemoteKey;
  /** `condition`: the test group's value; `default`: everyone else's. */
  scope: 'condition' | 'default';
  expected: string;
  live: string | null;
}

export interface ReadbackResult {
  matches: ReadbackItem[];
  mismatches: ReadbackItem[];
}

/**
 * Compare a proposal with a Remote Config template exported after publishing (`firebase remoteconfig:get`).
 * Each changed key must carry the proposed value under the experiment's condition, and its default (everyone
 * else) must still be the value before the experiment: a change published as the default reached every user.
 */
export function readbackExperiment(proposal: Pick<ExperimentProposal, 'changes'>, template: unknown, condition: string): ReadbackResult | { error: string } {
  const t = template as { parameters?: Record<string, unknown>; parameterGroups?: Record<string, { parameters?: Record<string, unknown> }> } | null;
  if (!t || typeof t !== 'object') return { error: 'not a Remote Config template' };
  const params: Record<string, unknown> = { ...(t.parameters ?? {}) };
  for (const g of Object.values(t.parameterGroups ?? {})) Object.assign(params, g?.parameters ?? {});
  if (Object.keys(params).length === 0) return { error: 'the template has no parameters' };
  const out: ReadbackResult = { matches: [], mismatches: [] };
  for (const c of proposal.changes) {
    const p = params[c.key] as { defaultValue?: { value?: unknown }; conditionalValues?: Record<string, { value?: unknown }> } | undefined;
    const value = (raw: unknown) => (typeof raw === 'string' ? raw : null);
    const cond: ReadbackItem = { key: c.key, scope: 'condition', expected: c.to, live: value(p?.conditionalValues?.[condition]?.value) };
    // A key the template leaves out keeps the app's shipped value, which is `from`.
    const def: ReadbackItem = { key: c.key, scope: 'default', expected: c.from, live: p === undefined || p.defaultValue === undefined ? c.from : value(p.defaultValue.value) };
    for (const item of [cond, def]) (item.live === item.expected ? out.matches : out.mismatches).push(item);
  }
  return out;
}
