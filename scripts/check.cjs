'use strict';

// The application and numerical checks need no npm packages.
// UI checks additionally need Playwright, installed Chrome and a running server.
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const args = process.argv.slice(2);
if (args.some(arg => arg !== '--ui')) {
  console.error('Usage: node scripts/check.cjs [--ui]');
  process.exit(2);
}
const checks = args.includes('--ui')
  ? ['verify-ui.cjs', 'verify-font-size.cjs']
  : ['verify-engine.cjs', 'verify-cfd.cjs', 'verify-experiments.cjs', 'verify-comparison-state.cjs'];
for (const filename of checks) {
  console.log('\nRunning ' + filename);
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'prototype', filename)], {
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log('\nAll ' + checks.length + ' check scripts passed.');
