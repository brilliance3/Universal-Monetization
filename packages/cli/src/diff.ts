/** Minimal unified diff (line-based LCS) for showing planned file changes. */
export function unifiedDiff(path: string, before: string | null, after: string, context = 3): string {
  const a = before === null ? [] : before.split('\n');
  const b = after.split('\n');
  const n = a.length;
  const m = b.length;
  // LCS table; files touched by `bum` are small (configs, entry points).
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const ops: { t: ' ' | '-' | '+'; line: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push({ t: ' ', line: a[i]! }); i++; j++; }
    else if (j < m && (i >= n || dp[i]![j + 1]! >= dp[i + 1]![j]!)) { ops.push({ t: '+', line: b[j]! }); j++; }
    else { ops.push({ t: '-', line: a[i]! }); i++; }
  }
  const header = [`--- ${before === null ? '/dev/null' : `a/${path}`}`, `+++ b/${path}`];
  const keep = ops.map((o, k) => o.t !== ' ' || ops.slice(Math.max(0, k - context), k + context + 1).some((x) => x.t !== ' '));
  const body: string[] = [];
  let skipping = false;
  ops.forEach((o, k) => {
    if (keep[k]) { body.push(`${o.t}${o.line}`); skipping = false; }
    else if (!skipping) { body.push('@@ … @@'); skipping = true; }
  });
  return [...header, ...body].join('\n');
}
