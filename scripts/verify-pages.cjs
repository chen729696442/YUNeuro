'use strict';

// 对实际发布目录提供独立静态服务，没有任何 API 代理；检查访客工作流与云端隔离。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { execFileSync, spawn } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const site = path.join(root, '.local/cloudflare-pages/site');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

function runUI(filename, baseURL) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, 'prototype', filename)], {
      cwd: root, stdio: 'inherit', env: { ...process.env, UI_BASE_URL: baseURL, UI_SCREENSHOTS: '0' },
    });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error(filename + ' 未通过，退出码 ' + code)));
  });
}

(async () => {
  execFileSync(process.execPath, [path.join(__dirname, 'build-pages.cjs')], { cwd: root, stdio: 'inherit' });
  const index = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  for (const match of index.matchAll(/(?:src|href)="([^"#]+\.(?:js|css|svg))"/g)) {
    assert.ok(fs.existsSync(path.join(site, match[1])), '发布资源缺失：' + match[1]);
  }
  assert.match(fs.readFileSync(path.join(site, 'deployment-config.js'), 'utf8'), /cloudEnabled: false/);
  assert.match(fs.readFileSync(path.join(root, 'prototype/deployment-config.js'), 'utf8'), /cloudEnabled: true/);
  console.log('PASS 发布资源完整，构建未改变完整服务配置');
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const filename = path.resolve(site, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!filename.startsWith(site + path.sep) || !fs.existsSync(filename) || !fs.statSync(filename).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(path.join(site, '404.html'))); return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(filename)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(filename));
  });
  await new Promise((resolve, reject) => { server.on('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const baseURL = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    assert.equal((await fetch(baseURL + '/api/auth/session')).status, 404);
    assert.equal((await fetch(baseURL + '/missing-page')).status, 404);
    console.log('PASS 静态服务不提供 API，未知地址返回 404');
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const requests = [], errors = [];
    page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api')) requests.push(request.url()); });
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
    await page.getByRole('button', { name: '使用指南', exact: true }).click();
    assert.match(await page.getByRole('dialog').innerText(), /公开体验版不提供云端保存/);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '关于 YUNeuro', exact: true }).click();
    assert.match(await page.getByRole('dialog').innerText(), /本站不上传实验快照/);
    await page.keyboard.press('Escape');
    console.log('PASS 指南与关于窗口说明当前静态功能范围');
    await page.goto(baseURL + '/?share=unavailable-test-token', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.neuroApp?.$el);
    assert.match(await page.getByRole('complementary', { name: '公开体验版说明' }).innerText(), /无法读取云端分享/);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(root, '.local/cloudflare-pages/public-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!window.neuroApp?.$el);
    await page.screenshot({ path: path.join(root, '.local/cloudflare-pages/public-desktop.png'), fullPage: true });
    console.log('PASS 旧分享参数不请求 API、无运行时错误；桌面与手机截图已生成');
    await browser.close(); browser = null;
    await runUI('verify-ui.cjs', baseURL);
    await runUI('verify-font-size.cjs', baseURL);
    await runUI('verify-model-ui.cjs', baseURL);
    await runUI('verify-model-graph.cjs', baseURL);
    await runUI('verify-model-samples.cjs', baseURL);
    await runUI('verify-model-tensors.cjs', baseURL);
    await runUI('verify-model-explanation.cjs', baseURL);
    console.log('Cloudflare Pages 实际发布目录检查通过；尚未执行云端部署。');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
