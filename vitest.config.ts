import { configDefaults, defineConfig } from 'vitest/config';

// Run the timed VM and lane simulations before the CPU-heavy mirror matches.
const sandboxTiming = [
  'packages/sandbox/test/sandbox.test.ts',
  'packages/sandbox/test/s16-lane-turret-strategy.test.ts',
];

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'sandbox-timing', include: sandboxTiming, sequence: { groupOrder: 0 } } },
      { test: { name: 'arena', exclude: [...configDefaults.exclude, ...sandboxTiming], sequence: { groupOrder: 1 } } },
    ],
  },
});
