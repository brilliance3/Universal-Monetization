import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DECISION_CODES, MESSAGE_NAMESPACES, retryMinutes, unavailableMessageKey } from '@brilliance/monetization-config-schema';

const dir = join(__dirname, '..', '..', 'i18n', 'catalogs');
const SOURCE = 'en';
const langs = readdirSync(dir).sort();
const namespaces = Object.values(MESSAGE_NAMESPACES);
type Tree = { [k: string]: string | Tree };
const load = (lang: string, ns: string): Tree => JSON.parse(readFileSync(join(dir, lang, `${ns}.json`), 'utf8')) as Tree;

function flatten(t: Tree, prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const [k, v] of Object.entries(t)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else flatten(v, key, out);
  }
  return out;
}
const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe('message catalogs (i18n/catalogs, universal-i18n layout)', () => {
  it('has the source language and Korean, each with both namespaces and nothing else', () => {
    expect(langs).toEqual(['en', 'ko']);
    for (const lang of langs) expect(readdirSync(join(dir, lang)).sort()).toEqual(namespaces.map((n) => `${n}.json`).sort());
  });

  it.each(namespaces)('every language has exactly the source keys and placeholders in %s', (ns) => {
    const source = flatten(load(SOURCE, ns));
    for (const lang of langs) {
      const t = flatten(load(lang, ns));
      expect([...t.keys()].sort(), `${lang}/${ns}`).toEqual([...source.keys()].sort());
      for (const [k, v] of t) {
        expect(v.trim().length, `${lang}/${ns}:${k} empty`).toBeGreaterThan(0);
        expect(placeholders(v), `${lang}/${ns}:${k} placeholders`).toEqual(placeholders(source.get(k)!));
        expect(v, `${lang}/${ns}:${k} uses {{x}}`).not.toMatch(/\{\{/);
      }
    }
  });

  it('Korean text is translated, not copied from English', () => {
    for (const ns of namespaces) for (const [k, v] of flatten(load('ko', ns))) expect(v, k).toMatch(/[가-힣]/);
  });

  it('has a message for every decision code that can block an ad', () => {
    const keys = flatten(load(SOURCE, MESSAGE_NAMESPACES.ads));
    for (const code of DECISION_CODES) {
      const key = unavailableMessageKey(code);
      if (code === 'ALLOWED') expect(key).toBeNull();
      else expect(keys.has(key!), key!).toBe(true);
    }
    expect([...keys.keys()].filter((k) => k.startsWith('unavailable.') && k !== 'unavailable.retryIn').length).toBe(DECISION_CODES.length - 1);
    expect(unavailableMessageKey({ code: 'NO_FILL' })).toBe('unavailable.NO_FILL');
  });

  it('keeps purchase text out of the ads namespace (so apps can gate it as critical)', () => {
    const ads = [...flatten(load(SOURCE, MESSAGE_NAMESPACES.ads)).keys()];
    expect(ads.some((k) => /removeAds|restore|price|purchase/i.test(k))).toBe(false);
    expect([...flatten(load(SOURCE, MESSAGE_NAMESPACES.payment)).keys()].every((k) => /^(removeAds|restore)\./.test(k))).toBe(true);
  });

  it('protection messages do not reveal why they apply', () => {
    for (const lang of langs) {
      const t = flatten(load(lang, MESSAGE_NAMESPACES.ads));
      for (const code of ['CHILD_PROTECTION', 'NEW_USER_PROTECTION']) expect(t.get(`unavailable.${code}`), `${lang} ${code}`).not.toMatch(/child|age|new user|아동|어린|나이|신규/i);
    }
  });

  it('retryMinutes rounds up and ignores missing hints', () => {
    expect(retryMinutes({ retryAfterMs: 1 })).toBe(1);
    expect(retryMinutes({ retryAfterMs: 60_000 })).toBe(1);
    expect(retryMinutes({ retryAfterMs: 61_000 })).toBe(2);
    expect(retryMinutes({})).toBeNull();
    expect(retryMinutes({ retryAfterMs: 0 })).toBeNull();
  });
});
