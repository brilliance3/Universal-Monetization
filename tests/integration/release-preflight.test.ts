import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { preflight, publishablePackages } from '../../tools/scripts/check-registry.mjs';

const root = join(import.meta.dirname, '..', '..');
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('release preflight (npm registry, read-only)', () => {
  it('lists every non-private package with its version', () => {
    const pkgs = publishablePackages(root);
    expect(pkgs.map((p) => p.name)).toContain('@brilliance/monetization');
    expect(pkgs.map((p) => p.name)).toContain('@brilliance/monetization-adapter-gpt');
    expect(pkgs.every((p) => /^\d+\.\d+\.\d+/.test(p.version))).toBe(true);
    expect(pkgs.some((p) => p.name.startsWith('@brilliance/example'))).toBe(false);
  });

  it('classifies new, updated, already published and unreachable packages', async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      if (url.endsWith('%2fnew')) return new Response('', { status: 404 });
      if (url.endsWith('%2fold')) return json(200, { versions: { '0.1.0': {} }, 'dist-tags': { latest: '0.1.0' } });
      if (url.endsWith('%2fsame')) return json(200, { versions: { '0.2.0': {} }, 'dist-tags': { latest: '0.2.0' } });
      if (url.endsWith('%2fdown')) return new Response('', { status: 503 });
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const packages = ['new', 'old', 'same', 'down', 'gone'].map((n) => ({ name: `@s/${n}`, version: '0.2.0' }));
    const r = await preflight({ packages, access: 'restricted', registry: 'https://registry.example/', fetch: fake });
    expect(urls[0]).toBe('https://registry.example/@s%2fnew');
    expect(r.results.map((x) => x.state)).toEqual(['new', 'update', 'already_published', 'unreachable', 'unreachable']);
    expect(r.results[1]!.latest).toBe('0.1.0');
    expect(r.results[3]!.detail).toBe('HTTP 503');
    expect(r.status).toBe('fail');
    expect(r.notes.join('\n')).toMatch(/restricted/);
    expect(r.notes.join('\n')).toMatch(/owns the scope/);

    const ok = await preflight({ packages: packages.slice(0, 2), access: 'public', fetch: fake });
    expect(ok).toMatchObject({ status: 'pass', registry: 'https://registry.npmjs.org' });
    expect(ok.notes.join('\n')).not.toMatch(/restricted/);
    expect((await preflight({ packages: packages.slice(3), access: 'public', fetch: fake })).status).toBe('unverified');
  });
});
