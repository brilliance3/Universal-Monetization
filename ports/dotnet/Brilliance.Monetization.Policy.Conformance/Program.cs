// Checks the C# ports against the TypeScript reference vectors: the policy engine against
// policy-vectors.json, the frequency controller against frequency-vectors.json and the core ad
// flow (session) against session-vectors.json and the AI usage engine against usage-vectors.json
// (plus its storage-backed meter against the reference's unit-test cases).
// Usage: dotnet run --project Brilliance.Monetization.Policy.Conformance [-- path/to/schemas/conformance]
// Exit code 0 when every vector matches, 1 otherwise.
using System.Text.Json;
using System.Text.Json.Nodes;
using Brilliance.Monetization.Frequency;
using Brilliance.Monetization.Policy;
using Brilliance.Monetization.Session;
using Brilliance.Monetization.Usage;

static string FindVectorsDir()
{
    for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir != null; dir = dir.Parent)
    {
        var candidate = Path.Combine(dir.FullName, "schemas", "conformance");
        if (File.Exists(Path.Combine(candidate, "policy-vectors.json"))) return candidate;
    }
    throw new FileNotFoundException("schemas/conformance not found above " + AppContext.BaseDirectory);
}

static bool B(JsonNode? n, string k) => n![k]!.GetValue<bool>();
static string S(JsonNode? n, string k) => n![k]!.GetValue<string>();
static string? OS(JsonNode? n, string k) => n![k]?.GetValue<string>();

static PolicyConfig ParseConfig(JsonNode j)
{
    var p = j["privacy"]!;
    return new PolicyConfig
    {
        Enabled = B(j, "enabled"),
        Mode = S(j, "mode"),
        Formats = j["formats"]!.AsObject().ToDictionary(kv => kv.Key, kv => kv.Value!.GetValue<bool>()),
        Placements = j["placements"]!.AsObject().ToDictionary(kv => kv.Key, kv => (IReadOnlyList<string>)kv.Value!.AsArray().Select(x => x!.GetValue<string>()).ToList()),
        BlockedContexts = j["blockedContexts"]!.AsArray().Select(x => x!.GetValue<string>()).ToList(),
        Privacy = new PrivacyConfig
        {
            Audience = S(p, "audience"),
            UnknownAgeMode = S(p, "unknownAgeMode"),
            PersonalizedAdsDefault = B(p, "personalizedAdsDefault"),
            ConsentRequired = B(p, "consentRequired"),
            AllowHouseAdsForChildren = B(p, "allowHouseAdsForChildren"),
        },
        KeepRewardedForPremium = B(j["entitlements"], "keepRewardedForPremium"),
        HideHouseAdsForPremium = B(j["entitlements"], "hideHouseAdsForPremium"),
    };
}

static LimitCheck ParseLimit(JsonNode j) => new LimitCheck
{
    Ok = B(j, "ok"),
    Code = OS(j, "code"),
    Reason = OS(j, "reason"),
    RetryAfterMs = j["retryAfterMs"]?.GetValue<long>(),
};

static PolicyInput ParseInput(JsonNode j, PolicyConfig config)
{
    var c = j["consent"]!;
    var pr = j["provider"];
    return new PolicyInput
    {
        Format = S(j, "format"),
        Context = S(j, "context"),
        Config = config,
        KillSwitch = B(j, "killSwitch"),
        RuntimeEnabled = B(j, "runtimeEnabled"),
        Consent = new ConsentState { Status = S(c, "status"), CanRequestAds = B(c, "canRequestAds"), PersonalizedAdsAllowed = B(c, "personalizedAdsAllowed"), AttStatus = OS(c, "attStatus") },
        Age = S(j, "age"),
        AdsRemoved = B(j["entitlements"], "adsRemoved"),
        NewUser = ParseLimit(j["newUser"]!),
        Frequency = ParseLimit(j["frequency"]!),
        AdShowing = B(j, "adShowing"),
        Online = B(j, "online"),
        TestMode = B(j, "testMode"),
        Provider = pr == null ? null : new ProviderState { Available = B(pr, "available"), Suspended = B(pr, "suspended"), Supports = B(pr, "supports"), Ready = pr["ready"]?.GetValue<bool>() },
    };
}

/// Same shape as the TypeScript decision, without `reason` (not compared).
static JsonObject ToJson(PolicyDecision d)
{
    var o = new JsonObject
    {
        ["allowed"] = d.Allowed,
        ["code"] = d.Code,
        ["step"] = d.Step,
        ["format"] = d.Format,
        ["context"] = d.Context,
    };
    if (d.RetryAfterMs.HasValue) o["retryAfterMs"] = d.RetryAfterMs.Value;
    if (d.RequestOptions != null)
    {
        o["requestOptions"] = new JsonObject
        {
            ["personalized"] = d.RequestOptions.Personalized,
            ["childDirectedTreatment"] = d.RequestOptions.ChildDirectedTreatment,
            ["underAgeOfConsent"] = d.RequestOptions.UnderAgeOfConsent,
            ["testMode"] = d.RequestOptions.TestMode,
        };
    }
    return o;
}

static JsonObject LimitJson(LimitCheck c)
{
    var o = new JsonObject { ["ok"] = c.Ok };
    if (c.Code != null) o["code"] = c.Code;
    if (c.RetryAfterMs.HasValue) o["retryAfterMs"] = c.RetryAfterMs.Value;
    return o;
}

static int CheckPolicy(string dir)
{
    var doc = JsonNode.Parse(File.ReadAllText(Path.Combine(dir, "policy-vectors.json")))!;
    var configs = doc["configs"]!.AsObject().ToDictionary(kv => kv.Key, kv => ParseConfig(kv.Value!));
    var vectors = doc["vectors"]!.AsArray();
    var failed = 0;
    foreach (var v in vectors)
    {
        var actual = ToJson(PolicyEngine.Evaluate(ParseInput(v!["input"]!, configs[S(v, "config")])));
        if (!JsonNode.DeepEquals(actual, v["expected"]))
        {
            failed++;
            Console.Error.WriteLine($"✖ {S(v, "id")}\n  expected {v["expected"]!.ToJsonString()}\n  actual   {actual.ToJsonString()}");
        }
    }
    if (failed == 0) Console.WriteLine($"✔ {vectors.Count} policy vectors match the TypeScript reference (format version {doc["version"]})");
    return failed;
}

static int CheckFrequency(string dir)
{
    var doc = JsonNode.Parse(File.ReadAllText(Path.Combine(dir, "frequency-vectors.json")))!;
    var startMs = doc["startMs"]!.GetValue<long>();
    var scenarios = doc["scenarios"]!.AsArray();
    int I(JsonNode f, string k) => f[k]!.GetValue<int>();
    var failed = 0;
    var checks = 0;
    foreach (var s in scenarios)
    {
        var f = s!["frequency"]!;
        var freq = new FrequencyConfig
        {
            MinimumCompletedSessions = I(f, "minimumCompletedSessions"),
            MinimumUsageSeconds = I(f, "minimumUsageSeconds"),
            InterstitialCooldownSeconds = I(f, "interstitialCooldownSeconds"),
            MaxInterstitialPerDay = I(f, "maxInterstitialPerDay"),
            MaxInterstitialPerSession = I(f, "maxInterstitialPerSession"),
            MaxRewardedPerDay = I(f, "maxRewardedPerDay"),
            RewardedCooldownSeconds = I(f, "rewardedCooldownSeconds"),
        };
        var storage = new MemoryFrequencyStorage();
        var t = startMs;
        var session = 0;
        FrequencyController Open()
        {
            var c = new FrequencyController(storage, "freq", () => t, "s" + ++session);
            c.Load();
            return c;
        }
        var fc = Open();
        var steps = s["steps"]!.AsArray();
        for (var i = 0; i < steps.Count; i++)
        {
            var step = steps[i]!;
            var op = S(step, "op");
            LimitCheck? actual = null;
            switch (op)
            {
                case "advance": t += step["ms"]!.GetValue<long>(); break;
                case "setClock": t = startMs + step["ms"]!.GetValue<long>(); break;
                case "impression": fc.RecordImpression(S(step, "format")); break;
                case "sessionCompleted": fc.RecordSessionCompleted(); break;
                case "usage": fc.AddUsageMs(step["ms"]!.GetValue<double>()); break;
                case "restart": fc = Open(); break;
                case "check": actual = fc.Check(S(step, "format"), freq); break;
                case "checkNewUser": actual = fc.CheckNewUser(freq); break;
                default:
                    failed++;
                    Console.Error.WriteLine($"✖ {S(s, "id")} step {i}: unknown op {op}");
                    break;
            }
            if (actual == null) continue;
            checks++;
            var got = LimitJson(actual);
            if (!JsonNode.DeepEquals(got, step["expected"]))
            {
                failed++;
                Console.Error.WriteLine($"✖ {S(s, "id")} step {i} ({op})\n  expected {step["expected"]!.ToJsonString()}\n  actual   {got.ToJsonString()}");
            }
        }
    }
    if (failed == 0) Console.WriteLine($"✔ {scenarios.Count} frequency scenarios ({checks} checks) match the TypeScript reference (format version {doc["version"]})");
    return failed;
}

static int CheckStorage()
{
    var failed = 0;
    void Expect(bool ok, string what)
    {
        if (ok) return;
        failed++;
        Console.Error.WriteLine("✖ storage: " + what);
    }
    var freq = new FrequencyConfig
    {
        MinimumCompletedSessions = 3, MinimumUsageSeconds = 0, InterstitialCooldownSeconds = 600,
        MaxInterstitialPerDay = 3, MaxInterstitialPerSession = 2, MaxRewardedPerDay = 5, RewardedCooldownSeconds = 0,
    };
    const long t0 = 1767225600000;
    // State written by a newer SDK: version 2 and an unknown field are kept and written back.
    var newer = new MemoryFrequencyStorage();
    newer.Values["k"] = "{\"v\":2,\"firstSeenAt\":" + t0 + ",\"completedSessions\":3,\"usageMs\":1500.5,\"maxSeenAt\":" + t0 +
        ",\"impressions\":[{\"f\":\"interstitial\",\"t\":" + t0 + "}],\"future\":{\"x\":[1,\"two \\\"q\\\" \\u00e9\"]}}";
    var a = new FrequencyController(newer, "k", () => t0 + 1000);
    a.Load();
    Expect(a.CheckNewUser(freq).Ok, "newer state keeps completed sessions");
    Expect(a.Check("interstitial", freq).Code == "COOLDOWN_ACTIVE", "newer state keeps impressions");
    a.RecordSessionCompleted();
    var saved = JsonNode.Parse(newer.Values["k"])!;
    Expect(saved["v"]!.GetValue<int>() == 2 && saved["completedSessions"]!.GetValue<int>() == 4 && saved["usageMs"]!.GetValue<double>() == 1500.5 &&
        JsonNode.DeepEquals(saved["future"], JsonNode.Parse("{\"x\":[1,\"two \\\"q\\\" é\"]}")), "newer version and unknown fields are written back: " + newer.Values["k"]);
    // Corrupt or invalid state starts fresh.
    var deep = new string('[', 100000) + new string(']', 100000);
    foreach (var raw in new[] { "{not json", "[]", "{\"v\":0}", "{\"v\":1,\"firstSeenAt\":0,\"completedSessions\":5,\"usageMs\":0,\"maxSeenAt\":0,\"impressions\":[{\"f\":1,\"t\":0}]}", "{\"v\":1,\"x\":" + deep + "}", "{\"v\":1,\"s\":\"\\uZZZZ\"}" })
    {
        var st = new MemoryFrequencyStorage();
        st.Values["k"] = raw;
        var c = new FrequencyController(st, "k", () => t0);
        c.Load();
        Expect(!c.CheckNewUser(freq).Ok, "invalid state starts fresh: " + (raw.Length > 60 ? raw.Substring(0, 60) + "…" : raw));
    }
    // A failing storage never throws.
    var f = new FrequencyController(new FailingStorage(), "k", () => t0);
    f.Load();
    f.RecordImpression("interstitial");
    Expect(f.Check("interstitial", freq).Code == "COOLDOWN_ACTIVE", "failing storage keeps working in memory");
    if (failed == 0) Console.WriteLine("✔ stored-state checks pass (newer versions, corrupt and deeply nested data, failing storage)");
    return failed;
}

static FrequencyConfig ParseFrequency(JsonNode f) => new FrequencyConfig
{
    MinimumCompletedSessions = f["minimumCompletedSessions"]!.GetValue<int>(),
    MinimumUsageSeconds = f["minimumUsageSeconds"]!.GetValue<int>(),
    InterstitialCooldownSeconds = f["interstitialCooldownSeconds"]!.GetValue<int>(),
    MaxInterstitialPerDay = f["maxInterstitialPerDay"]!.GetValue<int>(),
    MaxInterstitialPerSession = f["maxInterstitialPerSession"]!.GetValue<int>(),
    MaxRewardedPerDay = f["maxRewardedPerDay"]!.GetValue<int>(),
    RewardedCooldownSeconds = f["rewardedCooldownSeconds"]!.GetValue<int>(),
};

static ConsentState ParseConsent(JsonNode c) =>
    new ConsentState { Status = S(c, "status"), CanRequestAds = B(c, "canRequestAds"), PersonalizedAdsAllowed = B(c, "personalizedAdsAllowed"), AttStatus = OS(c, "attStatus") };

static JsonObject OptionsJson(AdRequestOptions o) => new JsonObject
{
    ["personalized"] = o.Personalized,
    ["childDirectedTreatment"] = o.ChildDirectedTreatment,
    ["underAgeOfConsent"] = o.UnderAgeOfConsent,
    ["testMode"] = o.TestMode,
};

static JsonObject DecisionJson(PolicyDecision d)
{
    var o = new JsonObject { ["allowed"] = d.Allowed, ["code"] = d.Code };
    if (d.RetryAfterMs.HasValue) o["retryAfterMs"] = d.RetryAfterMs.Value;
    return o;
}

/// Replays every session scenario against the C# core port; returns the number of differing steps.
static async Task<int> CheckSession(string dir)
{
    var doc = JsonNode.Parse(File.ReadAllText(Path.Combine(dir, "session-vectors.json")))!;
    var startMs = doc["startMs"]!.GetValue<long>();
    var scenarios = doc["scenarios"]!.AsArray();
    var failed = 0;
    var checks = 0;
    foreach (var s in scenarios)
    {
        var t = startMs;
        var prov = s!["provider"]!;
        var provider = new MockProvider(
            formats: prov["formats"] is JsonArray fa ? new HashSet<string>(fa.Select(x => x!.GetValue<string>())) : null,
            failInitialize: B(prov, "failInitialize"));
        var id = 0;
        var cfg = s["config"]!;
        var m = new Monetization(
            appId: "session-vectors",
            config: new SessionConfig { Policy = ParseConfig(cfg), Frequency = ParseFrequency(cfg["frequency"]!) },
            provider: provider,
            clock: () => t,
            initialConsent: s["initialConsent"] is JsonNode ic ? ParseConsent(ic) : null,
            age: S(s, "age"),
            online: B(s, "online"),
            testMode: B(s, "testMode"),
            idGenerator: () => "id-" + ++id);
        var seen = 0;
        var steps = s["steps"]!.AsArray();
        for (var i = 0; i < steps.Count; i++)
        {
            var step = steps[i]!;
            var op = S(step, "op");
            JsonNode? actual = null;
            var observing = true;
            switch (op)
            {
                case "advance": t += step["ms"]!.GetValue<long>(); observing = false; break;
                case "context": m.SetContext(S(step, "context")); observing = false; break;
                case "consent": m.SetConsent(ParseConsent(step["consent"]!)); observing = false; break;
                case "age": m.SetAge(S(step, "age")); observing = false; break;
                case "online": m.SetOnline(B(step, "online")); observing = false; break;
                case "adsRemoved": m.SetAdsRemoved(B(step, "value")); observing = false; break;
                case "runtimeEnabled": m.SetEnabled(B(step, "value")); observing = false; break;
                case "sessionCompleted": m.RecordSessionCompleted(); observing = false; break;
                case "ready": provider.SetReady(S(step, "format"), B(step, "ready")); observing = false; break;
                case "enqueue": provider.Enqueue(S(step, "format"), step["outcomes"]!.AsArray().Select(x => x!.GetValue<string>())); observing = false; break;
                case "dispose": await m.Dispose(); observing = false; break;
                case "initialize":
                {
                    var r = await m.Initialize();
                    actual = new JsonObject { ["adsActive"] = r.AdsActive, ["providerStatus"] = r.ProviderStatus };
                    break;
                }
                case "check": actual = DecisionJson(m.Check(S(step, "format"))); break;
                case "canShow": actual = DecisionJson(await m.CanShow(S(step, "format"))); break;
                case "preload": actual = JsonValue.Create(await m.Preload(S(step, "format"))); break;
                case "show":
                {
                    var r = await m.Show(S(step, "format"));
                    actual = new JsonObject { ["status"] = r.Status, ["code"] = r.Decision.Code };
                    break;
                }
                case "showRewarded":
                {
                    var competitive = step["competitive"]?.GetValue<bool>() == true;
                    var r = await m.ShowRewarded(new RewardSpec { Type = "coins", Amount = 10, AffectsCompetitiveOutcome = competitive });
                    actual = new JsonObject { ["status"] = r.Status, ["code"] = r.Decision.Code, ["rewardOutcome"] = r.RewardOutcome, ["rewardGranted"] = r.RewardGranted };
                    break;
                }
                case "calls":
                {
                    var arr = new JsonArray();
                    foreach (var c in provider.Calls.Skip(seen))
                    {
                        if (c.Method == "initialize")
                        {
                            var pc = (ProviderConfig)c.Arg!;
                            arr.Add(new JsonObject { ["method"] = "initialize", ["options"] = OptionsJson(pc.RequestOptions), ["testMode"] = pc.TestMode });
                        }
                        else if (c.Method == "show" || c.Method == "preload")
                        {
                            var req = (AdRequest)c.Arg!;
                            arr.Add(new JsonObject { ["method"] = c.Method, ["format"] = c.Format, ["options"] = req.Options == null ? null : OptionsJson(req.Options) });
                        }
                        else if (c.Method == "destroy")
                        {
                            arr.Add(new JsonObject { ["method"] = "destroy" });
                        }
                    }
                    seen = provider.Calls.Count;
                    actual = arr;
                    break;
                }
                default:
                    failed++;
                    Console.Error.WriteLine($"✖ {S(s, "id")} step {i}: unknown op {op}");
                    observing = false;
                    break;
            }
            if (!observing) continue;
            checks++;
            if (!JsonNode.DeepEquals(actual, step["expected"]))
            {
                failed++;
                Console.Error.WriteLine($"✖ {S(s, "id")} step {i} ({op} {OS(step, "format")})\n  expected {step["expected"]!.ToJsonString()}\n  actual   {actual?.ToJsonString()}");
            }
        }
    }
    if (failed == 0) Console.WriteLine($"✔ {scenarios.Count} session scenarios ({checks} steps) match the TypeScript reference (format version {doc["version"]})");
    return failed;
}

static AiUsageConfig ParseAi(JsonNode j)
{
    var top = j["rewardedTopUp"]!;
    return new AiUsageConfig
    {
        Enabled = B(j, "enabled"),
        UnitLabel = S(j, "unitLabel"),
        FreeTier = S(j, "freeTier"),
        Tiers = j["tiers"]!.AsArray().Select(t => new AiTierConfig
        {
            Id = S(t, "id"),
            Entitlement = OS(t, "entitlement"),
            DailyQuota = t!["dailyQuota"]?.GetValue<long>(),
            MonthlyQuota = t!["monthlyQuota"]?.GetValue<long>(),
        }).ToList(),
        RewardedTopUp = new AiRewardedTopUp { Enabled = B(top, "enabled"), UnitsPerAd = top["unitsPerAd"]!.GetValue<long>(), MaxPerDay = top["maxPerDay"]!.GetValue<long>() },
        DataSharingConsentRequired = B(j, "dataSharingConsentRequired"),
    };
}

static JsonObject UsageStateJson(AiUsageState s) => new JsonObject
{
    ["v"] = s.V, ["day"] = s.Day, ["dayUsed"] = s.DayUsed, ["month"] = s.Month, ["monthUsed"] = s.MonthUsed,
    ["topUpsToday"] = s.TopUpsToday, ["bonus"] = s.Bonus, ["credits"] = s.Credits,
    ["refs"] = new JsonArray(s.Refs.Select(r => (JsonNode?)JsonValue.Create(r)).ToArray()),
    ["dataSharingConsent"] = s.DataSharingConsent.HasValue ? JsonValue.Create(s.DataSharingConsent.Value) : null,
    ["maxSeenAt"] = s.MaxSeenAt,
};

static JsonObject UsageDecisionJson(AiUsageDecision d) => new JsonObject
{
    ["allowed"] = d.Allowed, ["code"] = d.Code, ["tier"] = d.Tier,
    ["quotaRemaining"] = d.QuotaRemaining.HasValue ? JsonValue.Create(d.QuotaRemaining.Value) : null,
    ["bonusRemaining"] = d.BonusRemaining, ["credits"] = d.Credits,
    ["totalRemaining"] = d.TotalRemaining.HasValue ? JsonValue.Create(d.TotalRemaining.Value) : null,
    ["offers"] = new JsonArray(d.Offers.Select(o => (JsonNode?)JsonValue.Create(o)).ToArray()),
    ["dailyResetAt"] = d.DailyResetAt,
};

static int CheckUsage(string dir)
{
    var doc = JsonNode.Parse(File.ReadAllText(Path.Combine(dir, "usage-vectors.json")))!;
    var startMs = doc["startMs"]!.GetValue<long>();
    var scenarios = doc["scenarios"]!.AsArray();
    var failed = 0;
    var compared = 0;
    foreach (var s in scenarios)
    {
        var ai = ParseAi(s!["ai"]!);
        var offset = s["dayOffsetMinutes"]!.GetValue<int>();
        var now = startMs;
        var state = UsageEngine.Empty(now, offset);
        var steps = s["steps"]!.AsArray();
        for (var i = 0; i < steps.Count; i++)
        {
            var step = steps[i]!;
            var op = S(step, "op");
            var products = step["products"]?.AsArray().Select(x => x!.GetValue<string>()).ToList() ?? new List<string>();
            JsonNode? actual = null;
            JsonNode? expected = null;
            switch (op)
            {
                case "advance": now += step["ms"]!.GetValue<long>(); break;
                case "setClock": now = startMs + step["ms"]!.GetValue<long>(); break;
                case "consent":
                    state = state.Copy();
                    state.DataSharingConsent = step["granted"]?.GetValue<bool>();
                    break;
                case "tier":
                    actual = JsonValue.Create(UsageEngine.ResolveTier(ai, products).Id);
                    expected = step["expected"];
                    break;
                case "evaluate":
                    actual = UsageDecisionJson(UsageEngine.Evaluate(ai, state, products, now, offset, step["units"]?.GetValue<double>() ?? 1));
                    expected = step["expected"];
                    break;
                case "consume":
                    state = UsageEngine.Consume(state, UsageEngine.ResolveTier(ai, products), step["units"]!.GetValue<double>(), now, offset);
                    actual = UsageStateJson(state);
                    expected = step["expectedState"];
                    break;
                case "grant":
                {
                    var g = step["grant"]!;
                    var r = UsageEngine.Grant(state, ai, new AiGrant { Kind = S(g, "kind"), Ref = S(g, "ref"), Units = g["units"]?.GetValue<double>() }, now, offset);
                    state = r.State;
                    actual = new JsonObject { ["outcome"] = r.Outcome, ["state"] = UsageStateJson(state) };
                    expected = new JsonObject { ["outcome"] = step["expected"]!.DeepClone(), ["state"] = step["expectedState"]!.DeepClone() };
                    break;
                }
                default:
                    failed++;
                    Console.Error.WriteLine($"✖ {S(s, "id")} step {i}: unknown op {op}");
                    continue;
            }
            if (expected == null) continue;
            compared++;
            if (!JsonNode.DeepEquals(actual, expected))
            {
                failed++;
                Console.Error.WriteLine($"✖ {S(s, "id")} step {i} ({op})\n  expected {expected.ToJsonString()}\n  actual   {actual?.ToJsonString()}");
            }
        }
    }
    if (failed == 0) Console.WriteLine($"✔ {scenarios.Count} AI usage scenarios ({compared} compared steps) match the TypeScript reference (format version {doc["version"]})");
    var bad = new AiUsageState { DayUsed = -1 };
    if (bad.IsValid() || !UsageEngine.Empty(startMs).IsValid()) { failed++; Console.Error.WriteLine("✖ usage state validation"); }
    return failed;
}

var vectorsDir = args.Length > 0 ? args[0] : FindVectorsDir();
// The storage-backed AI usage meter, checked against the reference's own unit-test cases
// (tests/unit/usage-engine.test.ts, AiUsageMeter); returns the number of failed checks.
static int CheckUsageMeter()
{
    var failed = 0;
    void Expect(bool ok, string what)
    {
        if (ok) return;
        failed++;
        Console.Error.WriteLine("✖ usage meter: " + what);
    }
    const long day = 24L * 60 * 60 * 1000;
    var t0 = new DateTimeOffset(2026, 1, 10, 12, 0, 0, TimeSpan.Zero).ToUnixTimeMilliseconds();
    AiUsageConfig Ai(bool enabled = true) => ParseAi(JsonNode.Parse(
        "{\"enabled\":" + (enabled ? "true" : "false") + ",\"unitLabel\":\"request\",\"freeTier\":\"free\",\"tiers\":[" +
        "{\"id\":\"free\",\"dailyQuota\":5,\"monthlyQuota\":50},{\"id\":\"plus\",\"entitlement\":\"ai_plus\",\"dailyQuota\":100,\"monthlyQuota\":1000}," +
        "{\"id\":\"pro\",\"entitlement\":\"ai_pro\",\"dailyQuota\":null,\"monthlyQuota\":5000}]," +
        "\"rewardedTopUp\":{\"enabled\":true,\"unitsPerAd\":3,\"maxPerDay\":2},\"dataSharingConsentRequired\":true}")!);
    var now = t0;
    long Clock() => now;
    AiUsageMeter Meter(IFrequencyStorage storage)
    {
        var m = new AiUsageMeter(storage, "ai", Ai(), Clock);
        m.Load();
        return m;
    }
    JsonObject Consented()
    {
        var e = UsageEngine.Empty(t0);
        e.DataSharingConsent = true;
        return UsageStateJson(e);
    }
    string With(string key, JsonNode? value) { var o = Consented(); o[key] = value; return o.ToJsonString(); }

    // Usage across restarts, with consent, tier and grants.
    {
        var storage = new MemoryFrequencyStorage();
        var a = Meter(storage);
        Expect(a.Check().Code == "AI_CONSENT_REQUIRED", "consent is asked first");
        a.SetDataSharingConsent(true);
        for (var i = 0; i < 5; i++) a.Record();
        var d = a.Check();
        Expect(d.Code == "DAILY_QUOTA_REACHED" && d.Offers.SequenceEqual(new[] { "rewarded_top_up", "upgrade" }), "daily quota with offers");
        Expect(a.Grant(new AiGrant { Kind = "rewarded_top_up", Ref = "tx1" }) == "granted", "first top-up granted");
        Expect(a.Grant(new AiGrant { Kind = "rewarded_top_up", Ref = "tx1" }) == "duplicate", "same top-up is a duplicate");
        var b = Meter(storage);
        Expect(b.Check().Allowed && b.Check().BonusRemaining == 3, "state survives a restart");
        b.SetProducts(new[] { "ai_plus" });
        Expect(b.Tier.Id == "plus" && b.Check().QuotaRemaining == 95, "owned product selects the tier");
        b.SetConfig(Ai(enabled: false));
        Expect(b.Check().Code == "AI_DISABLED", "config can be replaced");
        now += day;
        var snap = b.Snapshot();
        Expect(snap.DayUsed == 0 && snap.Bonus == 0 && snap.MonthUsed == 5, "a new day clears daily counters");
        now = t0;
    }
    // Activity before load is merged with the stored state, not lost.
    {
        var storage = new MemoryFrequencyStorage();
        var a = Meter(storage);
        a.SetDataSharingConsent(true);
        a.Record(2);
        a.Grant(new AiGrant { Kind = "purchase", Ref = "p1", Units = 10 });
        var b = new AiUsageMeter(storage, "ai", Ai(), Clock);
        b.Record();
        b.Grant(new AiGrant { Kind = "purchase", Ref = "p2", Units = 5 });
        b.Grant(new AiGrant { Kind = "rewarded_top_up", Ref = "r1" });
        b.Load();
        var s = b.Snapshot();
        Expect(s.DayUsed == 3 && s.MonthUsed == 3 && s.Credits == 15 && s.Bonus == 3 && s.TopUpsToday == 1 &&
            s.Refs.SequenceEqual(new[] { "p1", "p2", "r1" }) && s.DataSharingConsent == true, "early activity is merged: " + UsageStateJson(s).ToJsonString());
    }
    // An early consent answer wins; early usage from an older day is dropped from daily counters.
    {
        var storage = new MemoryFrequencyStorage();
        var a = Meter(storage);
        a.SetDataSharingConsent(true);
        a.Record(2);
        now = t0 + day;
        var b = new AiUsageMeter(storage, "ai", Ai(), Clock);
        now = t0;
        var c = new AiUsageMeter(storage, "ai", Ai(), Clock);
        c.Record();
        c.SetDataSharingConsent(false);
        now = t0 + day;
        c.Load();
        var s = c.Snapshot();
        Expect(s.DayUsed == 0 && s.MonthUsed == 3 && s.DataSharingConsent == false, "older early usage and early consent: " + UsageStateJson(s).ToJsonString());
        b.Load();
        Expect(b.Snapshot().DayUsed == 0, "a meter started ahead of the stored day keeps its day");
        now = t0;
    }
    // Fields a newer SDK wrote, and its version, are kept.
    {
        var stored = Consented();
        stored["v"] = 2;
        stored["future"] = new JsonObject { ["x"] = 1 };
        var storage = new MemoryFrequencyStorage();
        storage.Values["ai"] = stored.ToJsonString();
        var m = Meter(storage);
        m.Record();
        var saved = JsonNode.Parse(storage.Values["ai"])!;
        Expect(saved["v"]!.GetValue<long>() == 2 && JsonNode.DeepEquals(saved["future"], new JsonObject { ["x"] = 1 }) && saved["dayUsed"]!.GetValue<long>() == 1,
            "newer fields are written back");
    }
    // Corrupt or invalid state starts fresh; storage errors never throw.
    var withoutConsent = Consented();
    withoutConsent.Remove("dataSharingConsent");
    foreach (var raw in new[] { "{", "{\"v\":1}", With("month", "May"), With("refs", new JsonArray(1)), With("dataSharingConsent", "yes"),
        With("credits", -1), "null", withoutConsent.ToJsonString() })
    {
        var storage = new MemoryFrequencyStorage();
        storage.Values["ai"] = raw;
        Expect(Meter(storage).Snapshot().DataSharingConsent == null, "invalid state starts fresh: " + raw);
    }
    {
        var m = Meter(new FailingStorage());
        m.SetDataSharingConsent(true);
        Expect(m.Record().QuotaRemaining == 4, "failing storage keeps working in memory");
    }
    // The server copy replaces the state; malformed copies are refused.
    {
        var m = Meter(new MemoryFrequencyStorage());
        var server = UsageEngine.Empty(t0);
        server.DataSharingConsent = true;
        server.Credits = 42;
        Expect(m.ReplaceState(server), "server copy accepted");
        Expect(m.Check().Credits == 42, "server copy applied");
        var bad = server.Copy();
        bad.V = 0;
        Expect(!m.ReplaceState(bad), "malformed server copy refused");
    }
    // A failed grant is not persisted.
    {
        var storage = new MemoryFrequencyStorage();
        var m = Meter(storage);
        var before = storage.Values["ai"];
        now += 1000; // a write now would change maxSeenAt
        Expect(m.Grant(new AiGrant { Kind = "purchase", Ref = "x", Units = -1 }) == "invalid", "invalid grant refused");
        Expect(m.Grant(new AiGrant { Kind = "rewarded_top_up", Ref = "" }) == "invalid", "grant without a reference refused");
        Expect(storage.Values["ai"] == before, "invalid grant not written");
        now = t0;
    }
    if (failed == 0) Console.WriteLine("✔ AI usage meter checks pass (restarts, early activity, newer fields, corrupt data, failing storage, server copy)");
    return failed;
}

var totalFailed = CheckPolicy(vectorsDir) + CheckFrequency(vectorsDir) + CheckStorage() + await CheckSession(vectorsDir) + CheckUsage(vectorsDir) + CheckUsageMeter();
if (totalFailed > 0)
{
    Console.Error.WriteLine($"✖ {totalFailed} vectors or checks differ from the TypeScript reference");
    return 1;
}
return 0;

sealed class FailingStorage : IFrequencyStorage
{
    public string? Get(string key) => throw new IOException("read failed");
    public void Set(string key, string value) => throw new IOException("write failed");
}
