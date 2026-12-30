import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { EXIT, run, type Io } from '@brilliance/monetization-cli';
import { getPreset } from '@brilliance/monetization-config-schema';

const root = join(import.meta.dirname, '..', '..');
const ajv = new Ajv2020({ allErrors: true, strict: false });
(addFormats as unknown as { default: (a: Ajv2020) => void }).default(ajv);
const reportSchema = ajv.compile(JSON.parse(readFileSync(join(root, 'schemas/report.schema.json'), 'utf8')));

async function bum(cwd: string, ...argv: string[]) {
  let stdout = '';
  let stderr = '';
  const io: Io = { cwd, out: (t) => { stdout += `${t}\n`; }, err: (t) => { stderr += `${t}\n`; }, now: () => new Date('2026-12-30T00:00:00Z') };
  const code = await run(argv, io);
  return { code, stdout, stderr, json: () => JSON.parse(stdout) };
}

function dir(): string {
  const d = mkdtempSync(join(tmpdir(), 'bum-rx-'));
  writeFileSync(join(d, 'monetization.config.json'), JSON.stringify(getPreset('casual-game')));
  return d;
}

describe('bum revenue-export (BUM-04)', () => {
  it('exports labelled figures from webhook events, schema-valid, sandbox and duplicates out', async () => {
    const d = dir();
    copyFileSync(join(root, 'tests/fixtures/revenuecat/webhooks.json'), join(d, 'events.json'));
    const r = await bum(d, 'revenue-export', '--events', 'events.json', '--format', 'json');
    expect(r.code).toBe(EXIT.OK);
    const rep = r.json();
    expect(reportSchema(rep), JSON.stringify(reportSchema.errors)).toBe(true);
    expect(rep).toMatchObject({ reportType: 'monetization-revenue-export', status: 'pass', summary: { sandboxExcluded: 1, duplicateEvents: 1 } });
    expect(rep.data.byCurrency.find((c: { currency: string }) => c.currency === 'KRW').gross).toEqual({ value: 3300, basis: 'actual' });
    expect(rep.data.payout).toEqual({ value: null, basis: 'unknown' });
    expect(JSON.stringify(rep)).not.toMatch(/user-a|user-b|app_user_id/);
    expect(existsSync(join(d, 'reports/revenue-export.json'))).toBe(true);
  });

  it('sandbox only: no revenue, exit 3; unreadable file exit 3; missing flag exit 2', async () => {
    const d = dir();
    writeFileSync(join(d, 'sb.jsonl'), JSON.stringify({ event: { id: 's', type: 'INITIAL_PURCHASE', environment: 'SANDBOX', price: 1 } }) + '\n');
    const r = await bum(d, 'revenue-export', '--events', 'sb.jsonl', '--no-save');
    expect(r.code).toBe(EXIT.MISSING_EVIDENCE);
    expect(r.stderr).toMatch(/sandbox events are not revenue/);
    expect((await bum(d, 'revenue-export', '--events', 'nope.json')).code).toBe(EXIT.MISSING_EVIDENCE);
    writeFileSync(join(d, 'bad.json'), '[oops');
    expect((await bum(d, 'revenue-export', '--events', 'bad.json')).code).toBe(EXIT.MISSING_EVIDENCE);
    expect((await bum(d, 'revenue-export')).code).toBe(EXIT.ERROR);
  });
});

describe('bum experiment (BUM-05)', () => {
  const base = ['experiment', '--id', 'fewer-int', '--hypothesis', 'Fewer interstitials keep D7 retention', '--metric', 'D7 retention'];

  it('a reduction: proposal only, owner approval, not applied, schema-valid', async () => {
    const d = dir();
    const r = await bum(d, ...base, '--set', 'interstitial_max_per_day=2', '--format', 'json');
    expect(r.code, r.stderr).toBe(EXIT.OK);
    const rep = r.json();
    expect(reportSchema(rep), JSON.stringify(reportSchema.errors)).toBe(true);
    expect(rep.data.proposal).toMatchObject({ requiresOwnerApproval: true, applied: false, sharePercent: 10, durationDays: 14, publisherCheck: { expandsAdLoad: false } });
    expect(rep.data.proposal.changes[0]).toMatchObject({ key: 'interstitial_max_per_day', to: '2', direction: 'reduce' });
    expect(rep.data.proposal.guardrails.length).toBeGreaterThan(0);
  });

  it('an expansion within limits is flagged for App Publisher and owner review', async () => {
    const d = dir();
    const r = await bum(d, ...base, '--set', 'rewarded_max_per_day=12', '--format', 'json');
    expect(r.code, r.stderr).toBe(EXIT.OK);
    expect(r.json().data.proposal.publisherCheck.expandsAdLoad).toBe(true);
    expect(r.json().limitations.join(' ')).toMatch(/App Publisher policy check/);
  });

  it.each([
    [['--set', 'interstitial_cooldown_seconds=5'], /safety|cooldown|minimum|at least/i],
    [['--set', 'banner_enabled=true'], /shipped config has banner off/],
    [['--set', 'interstitial_enabled=1'], /shipped config has interstitial off/],
    [['--set', 'new_user_minimum_sessions=0', '--set', 'new_user_minimum_usage_seconds=0'], /lowering new-user protection/],
    [['--set', 'new_user_protection_enabled=false'], /new-user protection/],
    [['--set', 'price_tier=2'], /unknown Remote Config key/],
    [['--set', 'interstitial_max_per_day=2', '--share', '80'], /--share/],
    [['--set', 'interstitial_max_per_day=2', '--days', '3'], /--days/],
    [[], /nothing to test/],
  ])('refuses %j', async (extra, msg) => {
    const r = await bum(dir(), ...base, ...extra, '--no-save');
    expect(r.code).toBe(EXIT.VIOLATION);
    expect(r.stderr).toMatch(msg);
  });

  it('readback: matches the published condition value, flags a difference', async () => {
    const d = dir();
    await bum(d, ...base, '--set', 'interstitial_max_per_day=2');
    const tpl = (v: string) => ({ parameterGroups: { universal_monetization: { parameters: { interstitial_max_per_day: { defaultValue: { value: '3' }, conditionalValues: { exp_fewer_int: { value: v } } } } } } });
    writeFileSync(join(d, 'rc.json'), JSON.stringify(tpl('2')));
    const ok = await bum(d, 'experiment', '--readback', 'rc.json', '--proposal', 'reports/experiment-fewer-int.json', '--condition', 'exp_fewer_int', '--format', 'json');
    expect(ok.code, ok.stderr).toBe(EXIT.OK);
    expect(ok.json()).toMatchObject({ status: 'pass', mismatches: [] });
    writeFileSync(join(d, 'rc.json'), JSON.stringify(tpl('6')));
    const bad = await bum(d, 'experiment', '--readback', 'rc.json', '--proposal', 'reports/experiment-fewer-int.json', '--condition', 'exp_fewer_int');
    expect(bad.code).toBe(EXIT.VIOLATION);
    expect(bad.stdout).toMatch(/test group\): expected 2, live 6/);
    // Published as the default (every user) instead of under the condition: not a match.
    writeFileSync(join(d, 'all.json'), JSON.stringify({ parameterGroups: { universal_monetization: { parameters: { interstitial_max_per_day: { defaultValue: { value: '2' } } } } } }));
    const all = await bum(d, 'experiment', '--readback', join(d, 'all.json'), '--proposal', join(d, 'reports/experiment-fewer-int.json'), '--condition', 'exp_fewer_int', '--format', 'json');
    expect(all.code).toBe(EXIT.VIOLATION);
    expect(all.json().mismatches.map((m: { scope: string }) => m.scope).sort()).toEqual(['condition', 'default']);
    expect((await bum(d, 'experiment', '--readback', 'rc.json', '--proposal', 'reports/experiment-fewer-int.json')).code).toBe(EXIT.ERROR);
  });
});
