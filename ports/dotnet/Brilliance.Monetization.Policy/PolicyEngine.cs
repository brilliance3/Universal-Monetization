// C# port of the Universal Monetization policy engine (Unity / .NET).
//
// The TypeScript package @brilliance/monetization-policy-engine is the reference. This port must
// return the same decision (code, step, request options) for every vector in
// schemas/conformance/policy-vectors.json; the Conformance project checks that.
// Like the reference it performs no I/O, reads no clock and holds no state.
using System.Collections.Generic;
using System.Linq;

namespace Brilliance.Monetization.Policy
{
    /// <summary>Compiled-in safety floor. No config can relax it.</summary>
    public static class Safety
    {
        public static readonly IReadOnlyCollection<string> AppContexts = new HashSet<string>
        {
            "app_start", "home", "idle", "gameplay", "game_paused", "game_completed", "game_failed",
            "level_completed", "multiplayer_active", "multiplayer_completed", "screen_mirroring",
            "content_browsing", "content_completed", "editor_active", "learning_active",
            "learning_completed", "ai_processing", "payment_active", "authentication", "background",
            "unknown",
        };

        /// <summary>Contexts where no ad of any format may ever be shown.</summary>
        public static readonly IReadOnlyCollection<string> HardBlockedContexts = new HashSet<string>
        {
            "gameplay", "multiplayer_active", "screen_mirroring", "payment_active", "authentication", "background",
        };

        /// <summary>Additional contexts where forced (non-user-initiated) formats are never shown.</summary>
        public static readonly IReadOnlyCollection<string> HardBlockedContextsForForced =
            new HashSet<string>(HardBlockedContexts.Concat(new[] { "game_paused", "unknown", "app_start" }));

        public static readonly IReadOnlyDictionary<string, string> FormatToKey = new Dictionary<string, string>
        {
            ["rewarded"] = "rewarded",
            ["interstitial"] = "interstitial",
            ["banner"] = "banner",
            ["native"] = "native",
            ["app_open"] = "appOpen",
            ["rewarded_interstitial"] = "rewardedInterstitial",
            ["house_ad"] = "houseAd",
        };

        public static bool IsUserInitiated(string format) => format == "rewarded";
        public static bool IsThirdParty(string format) => format != "house_ad";

        public static bool IsHardBlocked(string context, string format, bool userInitiated)
        {
            if (HardBlockedContexts.Contains(context)) return true;
            if (userInitiated) return false;
            if (format == "app_open" && context == "app_start") return false;
            return HardBlockedContextsForForced.Contains(context);
        }

        public static string NormalizeContext(string? value) =>
            value != null && AppContexts.Contains(value) ? value : "unknown";
    }

    // ---- Input model (plain data; names follow the JSON schemas) ----

    public sealed class PrivacyConfig
    {
        /// <summary>general | mixed | child_directed</summary>
        public string Audience = "general";
        public string UnknownAgeMode = "restricted";
        public bool PersonalizedAdsDefault;
        public bool ConsentRequired = true;
        public bool AllowHouseAdsForChildren;
    }

    /// <summary>The resolved (validated) monetization config: the fields the policy reads.</summary>
    public sealed class PolicyConfig
    {
        public bool Enabled = true;
        public string Mode = "minimal";
        public IReadOnlyDictionary<string, bool> Formats = new Dictionary<string, bool>();
        public IReadOnlyDictionary<string, IReadOnlyList<string>> Placements = new Dictionary<string, IReadOnlyList<string>>();
        public IReadOnlyList<string> BlockedContexts = new List<string>();
        public PrivacyConfig Privacy = new PrivacyConfig();
        public bool KeepRewardedForPremium = true;
        public bool HideHouseAdsForPremium;
    }

    public sealed class ConsentState
    {
        public string Status = "unknown";
        public bool CanRequestAds;
        public bool PersonalizedAdsAllowed;
        public string? AttStatus;
    }

    /// <summary>Result of the new-user or frequency check, computed by the caller.</summary>
    public sealed class LimitCheck
    {
        public bool Ok = true;
        public string? Code;
        public string? Reason;
        public long? RetryAfterMs;
    }

    public sealed class ProviderState
    {
        public bool Available;
        public bool Suspended;
        public bool Supports;
        /// <summary>null = readiness not checked.</summary>
        public bool? Ready;
    }

    public sealed class PolicyInput
    {
        public string Format = "rewarded";
        public string Context = "unknown";
        public PolicyConfig Config = new PolicyConfig();
        public bool KillSwitch;
        public bool RuntimeEnabled = true;
        public ConsentState Consent = new ConsentState();
        /// <summary>adult | child | under_age_of_consent | unknown</summary>
        public string Age = "unknown";
        public bool AdsRemoved;
        public LimitCheck NewUser = new LimitCheck();
        public LimitCheck Frequency = new LimitCheck();
        public bool AdShowing;
        public bool Online = true;
        /// <summary>Leave null to run steps 1–6 only.</summary>
        public ProviderState? Provider;
        public bool TestMode = true;
    }

    // ---- Output ----

    public sealed class AdRequestOptions
    {
        public bool Personalized;
        public bool ChildDirectedTreatment;
        public bool UnderAgeOfConsent;
        public bool TestMode;
    }

    public sealed class PolicyDecision
    {
        public bool Allowed;
        public string Code = "ALLOWED";
        /// <summary>enabled | privacy | entitlement | context | new_user | frequency | provider; null when allowed.</summary>
        public string? Step;
        public string Format = "";
        public string Context = "";
        public string Reason = "";
        public long? RetryAfterMs;
        public AdRequestOptions? RequestOptions;
    }

    public static class PolicyEngine
    {
        public static bool IsChild(PolicyInput input) =>
            input.Config.Privacy.Audience == "child_directed" || input.Age == "child";

        private static PolicyDecision Block(PolicyInput input, string step, string code, string reason, long? retryAfterMs = null) =>
            new PolicyDecision
            {
                Allowed = false,
                Code = code,
                Step = step,
                Format = input.Format,
                Context = Safety.NormalizeContext(input.Context),
                Reason = reason,
                RetryAfterMs = retryAfterMs.HasValue && retryAfterMs.Value > 0 ? retryAfterMs : null,
            };

        private static string ContextCode(string context)
        {
            if (context == "gameplay" || context == "game_paused") return "ACTIVE_GAMEPLAY";
            if (context == "multiplayer_active") return "MULTIPLAYER_ACTIVE";
            return "UNSAFE_CONTEXT";
        }

        /// <summary>Privacy parameters attached to every allowed request.</summary>
        public static AdRequestOptions BuildRequestOptions(PolicyInput input)
        {
            var privacy = input.Config.Privacy;
            var ageRestricted = input.Age == "child" || input.Age == "under_age_of_consent" ||
                                (input.Age == "unknown" && privacy.UnknownAgeMode == "restricted");
            var attBlocks = input.Consent.AttStatus == "denied" || input.Consent.AttStatus == "restricted";
            return new AdRequestOptions
            {
                Personalized = privacy.PersonalizedAdsDefault && input.Consent.PersonalizedAdsAllowed && !ageRestricted && !attBlocks,
                ChildDirectedTreatment = privacy.Audience == "child_directed" || input.Age == "child" ||
                                         (privacy.Audience == "mixed" && input.Age == "unknown"),
                UnderAgeOfConsent = input.Age == "under_age_of_consent",
                TestMode = input.TestMode,
            };
        }

        /// <summary>Steps 1–6. Returns a block decision, or null when every pre-check passes.</summary>
        public static PolicyDecision? EvaluatePrechecks(PolicyInput input)
        {
            var config = input.Config;
            var format = input.Format;
            var context = Safety.NormalizeContext(input.Context);
            Safety.FormatToKey.TryGetValue(format, out var key);
            var userInitiated = Safety.IsUserInitiated(format);
            var thirdParty = Safety.IsThirdParty(format);

            // 1. Global enablement
            if (input.KillSwitch) return Block(input, "enabled", "ADS_DISABLED", "kill switch active");
            if (!config.Enabled) return Block(input, "enabled", "ADS_DISABLED", "monetization disabled in config");
            if (!input.RuntimeEnabled) return Block(input, "enabled", "ADS_DISABLED", "monetization disabled by app");
            if (config.Mode == "disabled") return Block(input, "enabled", "ADS_DISABLED", "mode is \"disabled\"");
            if (config.Mode == "rewarded_only" && format != "rewarded" && format != "house_ad")
                return Block(input, "enabled", "ADS_DISABLED", "mode is \"rewarded_only\"");
            if (key == null || !config.Formats.TryGetValue(key, out var on) || !on)
                return Block(input, "enabled", "ADS_DISABLED", $"format \"{format}\" disabled");

            // 2. Privacy & age
            if (IsChild(input))
            {
                if (thirdParty) return Block(input, "privacy", "CHILD_PROTECTION", "third-party ads are never shown to children");
                if (!config.Privacy.AllowHouseAdsForChildren) return Block(input, "privacy", "CHILD_PROTECTION", "house ads disabled for children");
            }
            if (thirdParty && config.Privacy.ConsentRequired && !input.Consent.CanRequestAds)
                return Block(input, "privacy", "CONSENT_REQUIRED", $"consent status \"{input.Consent.Status}\" does not permit ad requests");

            // 3. Purchases
            if (input.AdsRemoved)
            {
                if (format == "rewarded")
                {
                    if (!config.KeepRewardedForPremium) return Block(input, "entitlement", "PREMIUM_USER", "rewarded ads hidden for premium users");
                }
                else if (format == "house_ad")
                {
                    if (config.HideHouseAdsForPremium) return Block(input, "entitlement", "PREMIUM_USER", "house ads hidden for premium users");
                }
                else
                {
                    return Block(input, "entitlement", "PREMIUM_USER", "user purchased ad removal");
                }
            }

            // 4. Context & placement
            if (Safety.IsHardBlocked(context, format, userInitiated))
                return Block(input, "context", ContextCode(context), $"\"{context}\" is never an ad-safe context for {(userInitiated ? "any" : "forced")} ads");
            if (config.BlockedContexts.Contains(context))
                return Block(input, "context", ContextCode(context), $"\"{context}\" is a blocked context");
            if (!config.Placements.TryGetValue(key, out var placements) || !placements.Contains(context))
                return Block(input, "context", "UNSAFE_CONTEXT", $"\"{context}\" is not a configured placement for {format}");

            // 5. New-user protection (forced third-party formats only)
            if (!userInitiated && thirdParty && !input.NewUser.Ok)
                return Block(input, "new_user", "NEW_USER_PROTECTION", input.NewUser.Reason ?? "new user protection");

            // 6. Concurrency & frequency
            if (input.AdShowing) return Block(input, "frequency", "AD_ALREADY_SHOWING", "another ad is being shown");
            if (!input.Frequency.Ok)
                return Block(input, "frequency", input.Frequency.Code ?? "COOLDOWN_ACTIVE", input.Frequency.Reason ?? "frequency limit", input.Frequency.RetryAfterMs);
            return null;
        }

        /// <summary>Step 7.</summary>
        public static PolicyDecision? EvaluateProvider(PolicyInput input, ProviderState provider)
        {
            if (!input.Online && Safety.IsThirdParty(input.Format)) return Block(input, "provider", "OFFLINE", "device is offline");
            if (!provider.Available) return Block(input, "provider", "PROVIDER_NOT_READY", "no initialised provider for this format");
            if (provider.Suspended) return Block(input, "provider", "PROVIDER_NOT_READY", "provider suspended after repeated failures");
            if (!provider.Supports) return Block(input, "provider", "UNSUPPORTED_FORMAT", $"provider does not support {input.Format}");
            if (provider.Ready == false) return Block(input, "provider", "PROVIDER_NOT_READY", "ad not loaded");
            return null;
        }

        /// <summary>
        /// Decide whether an ad may be shown. Checks run in the fixed order of spec §5.1; the first
        /// failing check determines the returned code.
        /// </summary>
        public static PolicyDecision Evaluate(PolicyInput input)
        {
            var pre = EvaluatePrechecks(input);
            if (pre != null) return pre;
            if (input.Provider != null)
            {
                var p = EvaluateProvider(input, input.Provider);
                if (p != null) return p;
            }
            return new PolicyDecision
            {
                Allowed = true,
                Code = "ALLOWED",
                Step = null,
                Format = input.Format,
                Context = Safety.NormalizeContext(input.Context),
                Reason = "all policy checks passed",
                RequestOptions = BuildRequestOptions(input),
            };
        }
    }
}
