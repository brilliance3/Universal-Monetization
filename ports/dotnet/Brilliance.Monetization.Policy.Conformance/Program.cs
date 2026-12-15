// Checks the C# policy engine against the TypeScript reference vectors.
// Usage: dotnet run --project Brilliance.Monetization.Policy.Conformance [-- path/to/policy-vectors.json]
// Exit code 0 when every vector matches, 1 otherwise.
using System.Text.Json;
using System.Text.Json.Nodes;
using Brilliance.Monetization.Policy;

static string FindVectors()
{
    for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir != null; dir = dir.Parent)
    {
        var candidate = Path.Combine(dir.FullName, "schemas", "conformance", "policy-vectors.json");
        if (File.Exists(candidate)) return candidate;
    }
    throw new FileNotFoundException("schemas/conformance/policy-vectors.json not found above " + AppContext.BaseDirectory);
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

var path = args.Length > 0 ? args[0] : FindVectors();
var doc = JsonNode.Parse(File.ReadAllText(path))!;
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
if (failed > 0)
{
    Console.Error.WriteLine($"✖ {failed} of {vectors.Count} policy vectors differ from the TypeScript reference");
    return 1;
}
Console.WriteLine($"✔ {vectors.Count} policy vectors match the TypeScript reference (format version {doc["version"]})");
return 0;
