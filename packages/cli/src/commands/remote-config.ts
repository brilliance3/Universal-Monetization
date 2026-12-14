import { REMOTE_KEY_TYPES, remoteValuesFromConfig, type MonetizationConfig, type RemoteKey } from '@brilliance/monetization-config-schema';

const DESCRIPTIONS: Record<RemoteKey, string> = {
  monetization_enabled: 'Master switch for all ads (false = no ads).',
  monetization_policy_version: 'Policy contract version; must stay 1.x for this SDK.',
  monetization_mode: 'minimal | balanced | revenue_priority. Safety limits apply in every mode.',
  rewarded_enabled: 'Opt-in rewarded ads.',
  interstitial_enabled: 'Interstitials at natural breaks (never during gameplay, payment, sign-in).',
  banner_enabled: 'Banner ads.',
  native_ads_enabled: 'Native ads.',
  house_ads_enabled: 'Own promotions (house ads).',
  interstitial_cooldown_seconds: 'Seconds between interstitials. Values below the safety floor are refused.',
  interstitial_max_per_day: 'Interstitials per user per day (safety cap applies).',
  interstitial_max_per_session: 'Interstitials per session (safety cap applies).',
  rewarded_max_per_day: 'Rewarded ads per user per day.',
  new_user_protection_enabled: 'false removes new-user protection (not recommended).',
  new_user_minimum_sessions: 'Completed sessions before the first forced ad.',
  new_user_minimum_usage_seconds: 'Foreground seconds before the first forced ad.',
  cost_recovery_enabled: 'Report cost-recovery status (does not change ads by itself).',
  cost_recovery_target_ratio: 'Target net revenue / operating cost, in percent.',
  monetization_kill_switch: 'true stops every ad at once, fleet-wide. Honoured even if other values are invalid.',
};

export interface RemoteConfigTemplate {
  parameterGroups: Record<string, { description: string; parameters: Record<string, { defaultValue: { value: string }; valueType: string; description: string }> }>;
}

/**
 * Firebase Remote Config template (the format `firebase deploy --only remoteconfig` and
 * the REST API use) whose defaults reproduce the app's config, so publishing it changes
 * nothing until an operator edits a value.
 */
export function remoteConfigTemplate(config: MonetizationConfig): RemoteConfigTemplate {
  const values = remoteValuesFromConfig(config);
  const parameters: RemoteConfigTemplate['parameterGroups'][string]['parameters'] = {};
  for (const key of Object.keys(values) as RemoteKey[]) {
    parameters[key] = { defaultValue: { value: values[key] }, valueType: REMOTE_KEY_TYPES[key], description: DESCRIPTIONS[key] };
  }
  return {
    parameterGroups: {
      universal_monetization: { description: 'Brilliance Universal Monetization operating policy (spec §11.1). Validated on device; safety limits cannot be relaxed.', parameters },
    },
  };
}
