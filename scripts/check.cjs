'use strict';

// 页面运行与数值核验无需安装 npm 依赖。
// 界面核验另需 Playwright、本机 Chrome 和已经启动的页面服务。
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
