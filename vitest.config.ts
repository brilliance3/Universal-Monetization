import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const pkg = (p: string) => fileURLToPath(new URL(`./packages/${p}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@brilliance\/monetization$/, replacement: pkg('core/src/index.ts') },
      { find: /^@brilliance\/monetization-react$/, replacement: pkg('react/src/index.tsx') },
      { find: /^@brilliance\/monetization-cli$/, replacement: pkg('cli/src/index.ts') },
      ...['config-schema', 'context-engine', 'frequency-controller', 'policy-engine', 'reward-engine', 'usage-engine', 'revenue-engine', 'house-ads', 'adapter-storage', 'adapter-mock', 'adapter-admob', 'adapter-firebase', 'adapter-adsense', 'adapter-gpt', 'adapter-tcf', 'adapter-revenuecat', 'ssv'].map(
        (name) => ({ find: new RegExp(`^@brilliance/monetization-${name}$`), replacement: pkg(`${name}/src/index.ts`) }),
      ),
    ],
  },
  test: {
    include: ['tests/{unit,integration,contract}/**/*.test.{ts,tsx}'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**'],
      exclude: ['packages/*/src/**/*.generated.ts', 'packages/cli/src/bin.ts'],
      reporter: ['text-summary', 'json-summary', 'json'],
      thresholds: {
        // Release gate (spec §20.2): core policy engines ≥ 95 %.
        'packages/policy-engine/src/**': { statements: 95, branches: 95, functions: 95, lines: 95 },
        'packages/frequency-controller/src/**': { statements: 95, branches: 95, functions: 95, lines: 95 },
        'packages/context-engine/src/**': { statements: 95, branches: 95, functions: 95, lines: 95 },
        'packages/config-schema/src/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        'packages/reward-engine/src/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        // AI quotas decide what users may do and what they are charged for.
        'packages/usage-engine/src/**': { statements: 95, branches: 95, functions: 95, lines: 95 },
        // Revenue figures feed operator decisions (spec §10): parsers and rules must be pinned.
        'packages/revenue-engine/src/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        'packages/house-ads/src/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        // Provider adapters: behaviour is pinned by the contract kit and the fake plugin.
        'packages/adapter-admob/src/**': { statements: 95, branches: 90, functions: 90, lines: 95 },
        'packages/adapter-firebase/src/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        'packages/adapter-adsense/src/**': { statements: 95, branches: 90, functions: 90, lines: 95 },
        'packages/adapter-gpt/src/**': { statements: 95, branches: 90, functions: 90, lines: 95 },
        'packages/adapter-tcf/src/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        'packages/adapter-revenuecat/src/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        // Reward callback verification runs on the server and decides whether a reward is real.
        'packages/ssv/src/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
      },
    },
  },
});
