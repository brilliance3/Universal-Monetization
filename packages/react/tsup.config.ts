import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.tsx'],
  external: ['react'],
  format: ['esm', 'cjs'],
  dts: { compilerOptions: { composite: false } },
  tsconfig: 'tsconfig.build.json',
  clean: true,
  sourcemap: true,
  target: 'es2020',
});
