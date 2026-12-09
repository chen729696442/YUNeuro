'use strict';

// 对实际发布目录提供独立静态服务，没有任何 API 代理；检查访客工作流与云端隔离。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawn } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const target = args.find(arg => arg.startsWith('--target='))?.slice('--target='.length) || 'cloudflare';
const basePath = args.find(arg => arg.startsWith('--base-path='))?.slice('--base-path='.length) || (target === 'github' ? '/YUNeuro/' : '/');
const site = path.join(root, '.local', target + '-pages', 'site');
const buildArgs = ['--target=' + target, '--base-path=' + basePath];
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

function runUI(filename, baseURL) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'prototype', filename)], {
      // 既有套件自行拼接 /#models；无尾斜杠的目录请求由静态服务重定向至规范目录。
      cwd: root, stdio: 'inherit', env: { ...process.env, UI_BASE_URL: baseURL.replace(/\/$/, ''), UI_SCREENSHOTS: '0' },
    });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(filename + ' 未通过，退出码 ' + code)));
  });
}

(async () => {
  // 由构建入口统一拒绝未知目标、重复参数和越界站点路径，避免生成含糊的检查对象。
  if (args.some(arg => !/^--(?:target|base-path)=/.test(arg)) || new Set(args.map(arg => arg.split('=')[0])).size !== args.length) throw new Error('参数只接受一次 --target=cloudflare|github 和 --base-path=/仓库名/。');
  execFileSync(process.execPath, [path.join(__dirname, 'build-pages.cjs'), ...buildArgs], { cwd: root, stdio: 'inherit' });
  const index = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  for (const match of index.matchAll(/(?:src|href)="([^"#]+\.(?:js|css|svg))"/g)) {
    assert.ok(fs.existsSync(path.join(site, match[1])), '发布资源缺失：' + match[1]);
  }
  assert.match(fs.readFileSync(path.join(site, 'deployment-config.js'), 'utf8'), /cloudEnabled: false/);
  assert.match(fs.readFileSync(path.join(root, 'prototype/deployment-config.js'), 'utf8'), /cloudEnabled: true/);
  assert.equal(fs.existsSync(path.join(site, '.nojekyll')), target === 'github');
  assert.equal(fs.existsSync(path.join(site, '_headers')), target === 'cloudflare');
  assert.ok(fs.readFileSync(path.join(site, '404.html'), 'utf8').includes('href="' + basePath + '"'));
  console.log('PASS 发布资源完整，构建未改变完整服务配置');
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    // 模拟项目目录的规范尾斜杠；相对脚本和 models/... 始终从站点目录加载。
    if (basePath !== '/' && pathname === basePath.slice(0, -1)) {
      res.writeHead(308, { Location: basePath + new URL(req.url, 'http://localhost').search });
      res.end(); return;
    }
    const relative = pathname.startsWith(basePath) ? pathname.slice(basePath.length) : null;
    const filename = relative === null ? '' : path.resolve(site, relative || 'index.html');
    if (!filename.startsWith(site + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(site, '404.html'))); return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(filename)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(filename));
  });
  await new Promise((resolve, reject) => { server.on('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const baseURL = origin + basePath;
  let browser;
  try {
    assert.equal((await fetch(baseURL + 'api/auth/session')).status, 404);
    assert.equal((await fetch(origin + '/api/auth/session')).status, 404);
    assert.equal((await fetch(baseURL + 'missing-page')).status, 404);
    if (basePath !== '/') assert.equal((await fetch(origin + '/engine.js')).status, 404);
    console.log('PASS 静态服务不提供 API，未知地址返回 404');
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const requests = [], errors = [];
    page.on('request', request => { if (/\/api(?:\/|$)/.test(new URL(request.url()).pathname)) requests.push(request.url()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.neuroApp?.$el);
    assert.equal(await page.getByRole('button', { name: '云端实验', exact: true }).count(), 0);
    await page.getByRole('complementary', { name: '公开体验版说明' }).waitFor();
    const guard = await page.evaluate(async () => {
      const app = window.neuroApp;
      await app.openCloud();
      let rejected = false;
      try { await window.JianweiCloud.session(); } catch { rejected = true; }
      return { enabled: app.cloudEnabled, status: app.cloud.status, modal: app.modal, rejected };
    });
    assert.deepEqual(guard, { enabled: false, status: 'disabled', modal: '', rejected: true });
    assert.deepEqual(requests, []);
    console.log('PASS 公开体验提示、隐藏云入口、直接调用保护且零 API 请求');
    const loadedAssets = await page.evaluate(() => Array.from(document.querySelectorAll('script[src],link[rel="stylesheet"]'), element => element.src || element.href));
    assert.ok(loadedAssets.every(url => url.startsWith(baseURL)), '脚本和样式均从实际站点目录加载，不依赖外部 CDN 或本机地址');
    await page.goto(baseURL + 'missing/deep-page', { waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: '返回 YUNeuro', exact: true }).click();
    await page.waitForFunction(() => !!window.neuroApp?.$el);
    assert.equal(page.url(), baseURL, '嵌套错误页返回站点目录而不是账号根站点');
    console.log('PASS 相对资源与嵌套错误页返回路径兼容站点目录 ' + basePath);
    await page.getByRole('button', { name: '使用指南', exact: true }).click();
    assert.match(await page.getByRole('dialog').innerText(), /公开体验版不提供云端保存/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '关于 YUNeuro', exact: true }).click();
    assert.match(await page.getByRole('dialog').innerText(), /本站不上传实验快照/);
    await page.keyboard.press('Escape');
    console.log('PASS 指南与关于窗口说明当前静态功能范围');
    await page.goto(baseURL + '?share=unavailable-test-token', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.neuroApp?.$el);
    assert.match(await page.getByRole('complementary', { name: '公开体验版说明' }).innerText(), /无法读取云端分享/);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(site, '..', 'public-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.neuroApp?.$el);
    await page.screenshot({ path: path.join(site, '..', 'public-desktop.png'), fullPage: true });
    console.log('PASS 旧分享参数不请求 API、无运行时错误；桌面与手机截图已生成');
    await browser.close(); browser = null;
    await runUI('verify-ui.cjs', baseURL);
    await runUI('verify-font-size.cjs', baseURL);
    await runUI('verify-model-ui.cjs', baseURL);
    await runUI('verify-model-graph.cjs', baseURL);
    await runUI('verify-model-samples.cjs', baseURL);
    await runUI('verify-model-tensors.cjs', baseURL);
    await runUI('verify-model-explanation.cjs', baseURL);
    console.log((target === 'github' ? 'GitHub Pages' : 'Cloudflare Pages') + ' 实际发布目录检查通过；尚未执行云端部署。');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
