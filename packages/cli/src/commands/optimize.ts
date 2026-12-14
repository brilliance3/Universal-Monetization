import { FREQUENCY_LIMITS, parseRemoteValues, remoteValuesFromConfig, resolveConfig, type MonetizationConfig, type RemoteKey } from '@brilliance/monetization-config-schema';
import type { Recommendation } from '@brilliance/monetization-revenue-engine';

/** A proposed Remote Config value. Only ever in the "less ads" direction. */
export interface RemoteChange {
  key: RemoteKey;
  from: string;
  to: string;
  action: Recommendation['action'];
  reason: string;
}

/** Something a person has to do; `bum optimize` cannot express it as a Remote Config value. */
export interface ManualAction {
  action: Recommendation['action'];
  target: string | null;
  reason: string;
  suggestion: string;
}

export interface OptimizationProposal {
  changes: RemoteChange[];
  manual: ManualAction[];
  /** Expansion reviews: never turned into values, always need administrator approval. */
  approvals: ManualAction[];
  /** Remote values after the changes (= current values when there are none). */
  proposedValues: Record<RemoteKey, string>;
}

/**
 * Turn rule-based recommendations into Remote Config changes. Reductions only: the
 * function never raises a limit, enables a format or lowers a cooldown, and the result
 * is checked against the config validator (safety floor) before it is returned.
 */
export function proposeOptimization(config: MonetizationConfig, recs: readonly Recommendation[]): OptimizationProposal {
  const current = remoteValuesFromConfig(config);
  const next: Record<RemoteKey, string> = { ...current };
  const changes: RemoteChange[] = [];
  const manual: ManualAction[] = [];
  const approvals: ManualAction[] = [];
  const set = (key: RemoteKey, to: string, rec: Recommendation) => {
    if (next[key] === to) return;
    changes.push({ key, from: next[key], to, action: rec.action, reason: rec.reason });
    next[key] = to;
  };
  const f = config.frequency;
  const interstitialOn = config.enabled && config.formats.interstitial;

  for (const rec of recs) {
    switch (rec.action) {
      case 'reduce_forced_ad_frequency':
        if (!interstitialOn) break;
        if (f.maxInterstitialPerDay > 0) set('interstitial_max_per_day', String(Math.max(0, f.maxInterstitialPerDay - Math.max(1, Math.round(f.maxInterstitialPerDay * 0.25)))), rec);
        set('interstitial_cooldown_seconds', String(Math.min(FREQUENCY_LIMITS.interstitialCooldownSeconds.max, Math.ceil(f.interstitialCooldownSeconds * 1.5))), rec);
        break;
      case 'disable_forced_ads':
        if (interstitialOn) set('interstitial_enabled', 'false', rec);
        break;
      case 'suspend_provider':
        manual.push({ action: rec.action, target: rec.target ?? null, reason: rec.reason, suggestion: 'The SDK circuit breaker already suspends a failing provider at runtime. Check the adapter/SDK version; if errors persist, remove the provider from the app or set monetization_kill_switch = true.' });
        break;
      case 'disable_placement':
        manual.push({ action: rec.action, target: rec.target ?? null, reason: rec.reason, suggestion: `Stop requesting ads for placement "${rec.target ?? '?'}" in the app, or remove its context from monetization.config.json placements, and ship an update.` });
        break;
      case 'review_cost_and_monetization':
        approvals.push({ action: rec.action, target: rec.target ?? null, reason: rec.reason, suggestion: 'Review cost savings first (cost-optimizer). Any increase in ads needs administrator approval and is edited by a person in the Remote Config console within the safety limits; bum optimize never proposes it.' });
        break;
      default:
        break; // keep_safe_policy, keep_current_policy: nothing to change
    }
  }

  // Defence in depth: the proposal must parse cleanly and be no looser than today.
  const parsed = parseRemoteValues(next);
  if (parsed.errors.length > 0) throw new Error(`internal: proposal failed validation: ${parsed.errors.map((e) => e.message).join('; ')}`);
  const before = resolveConfig({ config, remote: current }).config;
  const after = resolveConfig({ config, remote: next }).config;
  if (
    after.frequency.maxInterstitialPerDay > before.frequency.maxInterstitialPerDay ||
    after.frequency.interstitialCooldownSeconds < before.frequency.interstitialCooldownSeconds ||
    (after.formats.interstitial && !before.formats.interstitial)
  ) {
    throw new Error('internal: proposal would increase ad load');
  }
  return { changes, manual, approvals, proposedValues: next };
}
