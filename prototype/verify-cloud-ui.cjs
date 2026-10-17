'use strict';

// Run against the Java + MySQL service (default :8080), or the same-origin Node proxy.
// All identities are synthetic and passwords exist only in this process. Created
// experiment records are deleted in finally; synthetic accounts remain for audit.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const baseURL = process.env.UI_BASE_URL || 'http://127.0.0.1:8080';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const recipientContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage(), recipient = await recipientContext.newPage();
  const pages = [page, recipient], errors = [], results = [];
  for (const current of pages) { current.setDefaultTimeout(10000); current.on('pageerror', error => errors.push(error.message)); }
  const identities = Array.from({ length: 2 }, () => ({ username: 'uitest_' + crypto.randomBytes(5).toString('hex'), password: crypto.randomBytes(18).toString('base64url') }));
  const check = async (name, action) => { try { await action(); results.push({ name, passed: true }); console.log('PASS ' + name); } catch (error) { results.push({ name, passed: false }); console.log('FAIL ' + name + ': ' + error.message); throw error; } };
  const dialog = current => current.getByRole('dialog', { name: '云端实验', exact: true });
  const open = async current => { await current.getByRole('button', { name: '云端实验', exact: true }).click(); await current.waitForFunction(() => window.neuroApp.cloud.busy === ''); };
  const close = async current => { await dialog(current).getByRole('button', { name: '关闭', exact: true }).click(); };
  const idle = current => current.waitForFunction(() => window.neuroApp.cloud.busy === '');
  const model = current => current.evaluate(() => ({ config: window.neuroApp.snapshot().config, state: window.neuroApp.snapshot().state, testMetrics: window.neuroApp.testMetrics, testExposure: window.neuroApp.testExposure }));
  const registerAndLogin = async (current, identity) => {
    await dialog(current).getByRole('button', { name: '创建账号', exact: true }).click();
    await current.getByLabel('用户名', { exact: true }).fill(identity.username);
    await current.getByLabel('密码', { exact: true }).fill(identity.password);
    await current.getByLabel('确认密码', { exact: true }).fill(identity.password);
    await dialog(current).getByRole('button', { name: '注册账号', exact: true }).click();
    await idle(current);
    assert.equal(await current.evaluate(() => window.neuroApp.cloud.user), null, '注册不会自动登录');
    assert.equal(await current.evaluate(() => window.neuroApp.cloud.authMode), 'login');
    await current.getByLabel('密码', { exact: true }).fill(identity.password);
    await dialog(current).getByRole('button', { name: '登录', exact: true }).click();
    await current.waitForFunction(() => Boolean(window.neuroApp.cloud.user) && !window.neuroApp.cloud.busy);
  };
  const record = (current, id) => current.locator('.cloud-record[data-cloud-id="' + id + '"]');
  let frozen, workbenchId, comparisonId, shareURL, recipientId, comparisonSnapshot;
  try {
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.neuroApp));
    await check('匿名可探索，打开云端窗口不修改实验', async () => {
      const before = await model(page); await open(page);
      assert.equal(await page.evaluate(() => window.neuroApp.cloud.status), 'online', '请先启动 Java + MySQL 完整服务');
      assert.equal(await page.evaluate(() => window.neuroApp.cloud.user), null);
      assert.deepEqual(await model(page), before);
      await page.keyboard.press('Tab');
      assert.equal(await dialog(page).evaluate(element => element.contains(document.activeElement)), true);
      await page.keyboard.press('Escape'); assert.equal(await dialog(page).count(), 0);
      await open(page);
    });
    await check('登录失败显示可操作错误且不误报服务离线', async () => {
      const before = await model(page);
      await page.getByLabel('用户名', { exact: true }).fill('uitest_missing_' + crypto.randomBytes(3).toString('hex'));
      await page.getByLabel('密码', { exact: true }).fill(identities[0].password);
      await dialog(page).getByRole('button', { name: '登录', exact: true }).click(); await idle(page);
      assert.match(await page.evaluate(() => window.neuroApp.cloud.error), /用户名或密码/);
      assert.equal(await page.evaluate(() => window.neuroApp.cloud.status), 'online');
      assert.deepEqual(await model(page), before);
    });
    await check('实际注册和登录；密码不写入浏览器存储', async () => {
      await registerAndLogin(page, identities[0]);
      assert.equal(await page.evaluate(() => window.neuroApp.cloud.error), '');
      const stored = await page.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
      assert.equal(stored.includes(identities[0].password), false);
      assert.equal(await page.evaluate(() => window.neuroApp.cloud.auth.password), '');
      await close(page);
    });
    await check('工作台冻结快照保存且不改变参数、终评或测试暴露次数', async () => {
      await page.evaluate(() => { const app = window.neuroApp; app.changeDataset('xor'); for (let i = 0; i < 3; i++) { app.resetExperiment(); app.singleStep(); app.singleStep(); app.singleStep(); app.finalizeExperiment(); } });
      frozen = await model(page); await open(page);
      await page.getByLabel('新档案名称', { exact: true }).fill('<img src=x onerror=alert(1)> 冻结实验');
      await dialog(page).getByRole('button', { name: '保存当前工作台', exact: true }).click(); await idle(page);
      assert.equal(await page.evaluate(() => window.neuroApp.cloud.error), '');
      workbenchId = await page.evaluate(() => window.neuroApp.cloud.items[0].id);
      assert.equal(await record(page, workbenchId).locator('img').count(), 0, '名称必须作为文本显示');
      assert.deepEqual(await model(page), frozen);
    });
    await check('刷新保留会话与云档案，确认载入后恢复冻结缓存', async () => {
      await page.reload({ waitUntil: 'networkidle' }); await open(page);
      assert.equal(await record(page, workbenchId).count(), 1);
      const before = await model(page);
      await record(page, workbenchId).getByRole('button', { name: '载入', exact: true }).click();
      assert.deepEqual(await model(page), before, '载入前的确认不改变实验');
      await record(page, workbenchId).getByRole('button', { name: '载入并替换当前实验', exact: true }).click(); await idle(page);
      assert.deepEqual(await model(page), frozen);
      await page.getByRole('button', { name: '单步', exact: true }).isDisabled().then(value => assert.equal(value, true));
    });
    await check('创建只读分享，匿名查看不恢复模型或重新终评', async () => {
      await open(page);
      await record(page, workbenchId).getByRole('button', { name: '创建只读分享', exact: true }).click(); await idle(page);
      shareURL = await page.evaluate(id => window.neuroApp.cloudShareLink(window.neuroApp.cloud.items.find(item => item.id === id)), workbenchId);
      assert.match(shareURL, /\?share=/);
      await recipient.goto(shareURL, { waitUntil: 'networkidle' });
      await recipient.waitForFunction(() => Boolean(window.neuroApp.cloud.share));
      assert.equal(await dialog(recipient).getByText('只读快照', { exact: true }).count(), 1);
      assert.equal(await recipient.locator('.cloud-workspace img').count(), 0);
      const state = await model(recipient);
      assert.equal(state.config.dataset, 'circle'); assert.equal(state.state.stepCount, 600); assert.equal(state.testMetrics, null);
      assert.equal(state.state.finalized, false);
      assert.equal(await dialog(recipient).getByRole('button', { name: '载入', exact: true }).count(), 0);
    });
    await check('分享先登录复制，副本归属独立且复制时不覆盖当前工作台', async () => {
      const before = await model(recipient);
      await dialog(recipient).getByRole('button', { name: '复制到我的实验', exact: true }).click();
      await registerAndLogin(recipient, identities[1]);
      assert.equal(await recipient.evaluate(() => window.neuroApp.cloud.section), 'shared');
      await dialog(recipient).getByRole('button', { name: '复制到我的实验', exact: true }).click(); await idle(recipient);
      recipientId = await recipient.evaluate(() => window.neuroApp.cloud.sharedCopiedId);
      assert.ok(recipientId); assert.notEqual(recipientId, workbenchId);
      assert.deepEqual(await model(recipient), before);
      const forbidden = await recipient.evaluate(async id => { const r = await fetch('/api/experiments/' + id); return r.status; }, workbenchId);
      assert.ok([403, 404].includes(forbidden));
      await dialog(recipient).getByRole('button', { name: '查看我的副本并载入', exact: true }).click();
      await record(recipient, recipientId).getByRole('button', { name: '载入并替换当前实验', exact: true }).click(); await idle(recipient);
      const restored = await model(recipient);
      assert.deepEqual(restored.config, frozen.config); assert.deepEqual(restored.state, frozen.state); assert.deepEqual(restored.testMetrics, frozen.testMetrics);
      assert.equal(restored.testExposure, frozen.testExposure, '跨浏览器复制保留原有测试查看次数');
    });
    await check('撤销分享后公开链接失效，已经复制的独立档案仍保留', async () => {
      await record(page, workbenchId).getByRole('button', { name: '撤销分享', exact: true }).click(); await idle(page);
      const revoked = await recipient.evaluate(async url => { const token = new URL(url).searchParams.get('share'); return (await fetch('/api/shares/' + encodeURIComponent(token))).status; }, shareURL);
      assert.equal(revoked, 404);
      await open(recipient); assert.equal(await record(recipient, recipientId).count(), 1);
    });
    await check('未冻结快照跨浏览器恢复仍保留已见测试警告', async () => {
      await close(page); await page.evaluate(() => window.neuroApp.resetExperiment()); await open(page);
      await page.getByLabel('新档案名称', { exact: true }).fill('保留已见测试警告');
      await dialog(page).getByRole('button', { name: '保存当前工作台', exact: true }).click(); await idle(page);
      const id = await page.evaluate(() => window.neuroApp.cloud.items.find(item => item.title === '保留已见测试警告').id);
      await record(page, id).getByRole('button', { name: '创建只读分享', exact: true }).click(); await idle(page);
      const link = await page.evaluate(id => window.neuroApp.cloudShareLink(window.neuroApp.cloud.items.find(item => item.id === id)), id);
      await recipient.evaluate(() => localStorage.removeItem('jianwei-test-exposure'));
      await recipient.goto(link, { waitUntil: 'networkidle' }); await recipient.waitForFunction(() => Boolean(window.neuroApp.cloud.share));
      await dialog(recipient).getByRole('button', { name: '复制到我的实验', exact: true }).click(); await idle(recipient);
      const copiedId = await recipient.evaluate(() => window.neuroApp.cloud.sharedCopiedId);
      await dialog(recipient).getByRole('button', { name: '查看我的副本并载入', exact: true }).click();
      await record(recipient, copiedId).getByRole('button', { name: '载入并替换当前实验', exact: true }).click(); await idle(recipient);
      const restored = await model(recipient);
      assert.equal(restored.state.finalized, false); assert.equal(restored.testMetrics, null); assert.equal(restored.testExposure, frozen.testExposure);
      assert.equal(await recipient.locator('.exposure-note').count(), 1);
    });
    await check('对照的左右参数、历史、选择、冻结终评可跨刷新恢复', async () => {
      await close(page);
      await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '对照实验', exact: true }).click();
      comparisonSnapshot = await page.evaluate(() => { const c = window.neuroApp.$refs.comparisonLab; c.advance(8); c.choose('left'); c.finalize(); return c.exportCloudSnapshot(); });
      await open(page); await page.getByLabel('新档案名称', { exact: true }).fill('云端对照回归检查');
      await dialog(page).getByRole('button', { name: '保存当前对照', exact: true }).click(); await idle(page);
      assert.equal(await page.evaluate(() => window.neuroApp.cloud.error), '');
      comparisonId = await page.evaluate(() => window.neuroApp.cloud.items.find(item => item.kind === 'comparison').id);
      await page.reload({ waitUntil: 'networkidle' }); await open(page);
      await record(page, comparisonId).getByRole('button', { name: '载入', exact: true }).click();
      await record(page, comparisonId).getByRole('button', { name: '载入并替换当前实验', exact: true }).click(); await idle(page);
      const restored = await page.evaluate(() => window.neuroApp.$refs.comparisonLab.exportCloudSnapshot());
      assert.deepEqual(restored.controller, comparisonSnapshot.controller); assert.deepEqual(restored.history, comparisonSnapshot.history);
      assert.equal(restored.selectedSide, comparisonSnapshot.selectedSide); assert.equal(restored.metric, comparisonSnapshot.metric);
    });
    await check('移动大字号云档案与表单无水平溢出', async () => {
      await open(page); await page.evaluate(() => window.neuroApp.setFontScale(150));
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const size = await page.evaluate(() => ({ viewport: innerWidth, body: document.body.scrollWidth, modal: document.querySelector('.cloud-dialog').scrollWidth, panel: document.querySelector('.cloud-dialog').clientWidth }));
        assert.ok(size.body <= size.viewport + 1, JSON.stringify(size)); assert.ok(size.modal <= size.panel + 1, JSON.stringify(size));
      }
      if (process.env.UI_SCREENSHOTS !== '0') { await fs.mkdir(path.join(__dirname, 'preview'), { recursive: true }); await page.screenshot({ path: path.join(__dirname, 'preview', 'v03-cloud-mobile.png') }); }
      await page.setViewportSize({ width: 1440, height: 1000 }); await page.evaluate(() => window.neuroApp.setFontScale(100));
      if (process.env.UI_SCREENSHOTS !== '0') await page.screenshot({ path: path.join(__dirname, 'preview', 'v03-cloud-desktop.png') });
    });
    await check('会话失效和云端离线反馈不改变当前实验', async () => {
      const before = await model(page);
      await page.route('**/api/experiments', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ message: '登录已失效，请重新登录。' }) }));
      await dialog(page).getByRole('button', { name: '刷新档案', exact: true }).click(); await idle(page);
      assert.equal(await page.evaluate(() => window.neuroApp.cloud.user), null);
      assert.deepEqual(await model(page), before); await page.unroute('**/api/experiments');
      await page.route('**/api/auth/session', route => route.fulfill({ status: 404, contentType: 'text/html', body: 'Not Found' }));
      await close(page); await open(page);
      assert.match(await page.evaluate(() => window.neuroApp.cloud.error), /Java 完整服务/);
      assert.deepEqual(await model(page), before); await page.unroute('**/api/auth/session');
    });
    await check('没有页面运行时错误', async () => { assert.deepEqual(errors, []); });
  } finally {
    // Log in with the synthetic identities to clean up even after an expired-session test.
    for (let index = 0; index < pages.length; index++) {
      try {
        await pages[index].unrouteAll({ behavior: 'ignoreErrors' });
        await pages[index].evaluate(async identity => {
          await window.JianweiCloud.login(identity.username, identity.password);
          const { items } = await window.JianweiCloud.list();
          for (const item of items) await window.JianweiCloud.remove(item.id);
          await window.JianweiCloud.logout();
        }, identities[index]);
      } catch { /* An unavailable service may prevent fixture cleanup; never print credentials. */ }
    }
    await browser.close();
    console.log('\n' + results.filter(item => item.passed).length + '/' + results.length + ' cloud UI checks passed.');
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
