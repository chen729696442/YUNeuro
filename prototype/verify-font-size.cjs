'use strict';

// Start the local server first. Uses installed Chrome and Playwright via NODE_PATH.
// This verifies rendered UI and interactions; it does not write preview screenshots.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const baseURL = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';
const views = ['实验工作台', '案例库', '对照实验', '网络图谱', '函数实验', '反向传播', 'CFD 代理模型'];

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  const results = [];
  page.on('pageerror', error => errors.push(error.message));

  const trigger = current => current.getByRole('button', { name: '字体大小设置', exact: true });
  const panel = current => current.getByRole('dialog', { name: '字体大小设置面板', exact: true });
  const openPanel = async current => {
    if (!(await panel(current).isVisible())) await trigger(current).click();
    await panel(current).waitFor();
    assert.equal(await trigger(current).getAttribute('aria-expanded'), 'true');
  };
  const closePanel = async current => {
    if (await panel(current).isVisible()) {
      await panel(current).getByRole('button', { name: '关闭字体大小设置', exact: true }).click();
    }
    assert.equal(await trigger(current).getAttribute('aria-expanded'), 'false');
  };
  const nav = name => page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name, exact: true });
  const fontState = current => current.evaluate(() => ({
    scale: window.neuroApp.fontScale,
    heading: parseFloat(getComputedStyle(document.querySelector('main h1')).fontSize),
    body: parseFloat(getComputedStyle(document.body).fontSize),
    configurationLabel: document.querySelector('.control-title')
      ? parseFloat(getComputedStyle(document.querySelector('.control-title')).fontSize) : null,
  }));
  const modelState = () => page.evaluate(() => ({
    snapshot: window.neuroApp.snapshot(),
    running: window.neuroApp.running,
    finalized: window.neuroApp.finalized,
    testMetrics: window.neuroApp.testMetrics,
  }));
  const rangeKey = async (current, key) => {
    await openPanel(current);
    await current.locator('#font-size-range').focus();
    await current.keyboard.press(key);
    await current.waitForTimeout(30);
  };
  const load = async current => {
    await current.goto(baseURL, { waitUntil: 'networkidle' });
    await current.waitForFunction(() => Boolean(window.neuroApp?.$el));
    await trigger(current).waitFor();
  };
  const check = async (name, run) => {
    try {
      await run();
      results.push({ name, passed: true });
      console.log(`PASS ${name}`);
    } catch (error) {
      results.push({ name, passed: false });
      console.error(`FAIL ${name}: ${error.message}`);
    }
  };

  // Text that matters for controls, navigation, instructions, and displayed results.
  // SVGs retain their own diagram coordinate scale and are intentionally excluded.
  const importantTextSelectors = [
    'main h1', 'main h2', 'main h3', '.page-heading p', '.control-title',
    '.config-footer', '.training-bar .button', '.step-counter', '.inspect-values',
    '.prediction-row', '.final-evaluation p', '.final-evaluation .button',
    '.protocol-strip strong', '.protocol-strip small', '.lv-case p',
    '.lv-score-list dt', '.lv-score-list dd', '.lv-final-card p',
    '.lv-final-controls .button', '.lv-cfd-actions .button',
  ].join(',');

  const assertLayout = async (label, includePanel = false) => {
    const result = await page.evaluate(({ selectors, includePanel }) => {
      const html = document.documentElement;
      const visible = element => {
        if (!element) return false;
        const box = element.getBoundingClientRect();
        const css = getComputedStyle(element);
        return box.width > 0 && box.height > 0 && css.display !== 'none' && css.visibility !== 'hidden';
      };
      const box = element => {
        const r = element.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      const inside = (inner, outer) => inner.left >= outer.left - 1 && inner.right <= outer.right + 1
        && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
      const topbar = document.querySelector('.topbar');
      const headerBox = box(topbar);
      const headerChildren = [...topbar.children].filter(visible).map(element => ({
        selector: element.className, box: box(element),
      }));
      const headerOutside = headerChildren.filter(item => !inside(item.box, headerBox));
      const headerOverlap = [];
      for (let i = 0; i < headerChildren.length; i += 1) {
        for (let j = i + 1; j < headerChildren.length; j += 1) {
          const a = headerChildren[i].box, b = headerChildren[j].box;
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
              && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
            headerOverlap.push([headerChildren[i].selector, headerChildren[j].selector]);
          }
        }
      }
      const clipping = [];
      const nodes = new Set();
      [...document.querySelectorAll(selectors)].filter(visible).forEach(element => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) nodes.add(walker.currentNode);
      });
      nodes.forEach(node => {
        if (!node.textContent.trim()) return;
        const parent = node.parentElement;
        if (!parent || parent.closest('svg,select,option,.sr-only,[aria-hidden="true"]') || !visible(parent)) return;
        if (parseFloat(getComputedStyle(parent).fontSize) === 0) return;
        const range = document.createRange();
        range.selectNodeContents(node);
        const textBoxes = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0);
        for (let ancestor = parent; ancestor && ancestor !== document.body; ancestor = ancestor.parentElement) {
          const css = getComputedStyle(ancestor);
          const clipsX = /^(hidden|clip)$/.test(css.overflowX);
          const clipsY = /^(hidden|clip)$/.test(css.overflowY);
          if (!clipsX && !clipsY) continue;
          const bounds = ancestor.getBoundingClientRect();
          if (textBoxes.some(r => (clipsX && (r.left < bounds.left - 1 || r.right > bounds.right + 1))
              || (clipsY && (r.top < bounds.top - 1 || r.bottom > bounds.bottom + 1)))) {
            clipping.push({ text: node.textContent.trim().slice(0, 70), ancestor: ancestor.className });
            break;
          }
        }
      });
      const dialog = document.querySelector('[role="dialog"][aria-label="字体大小设置面板"]');
      return {
        viewport: innerWidth, htmlWidth: html.scrollWidth, bodyWidth: document.body.scrollWidth,
        headerOutside, headerOverlap, clipping,
        panelBounds: includePanel && dialog ? box(dialog) : null,
      };
    }, { selectors: importantTextSelectors, includePanel });
    assert.ok(result.htmlWidth <= result.viewport + 1, `${label} html横向溢出：${JSON.stringify(result)}`);
    assert.ok(result.bodyWidth <= result.viewport + 1, `${label} body横向溢出：${JSON.stringify(result)}`);
    assert.deepEqual(result.headerOutside, [], `${label} 顶栏内容越界`);
    assert.deepEqual(result.headerOverlap, [], `${label} 顶栏区块重叠`);
    assert.deepEqual(result.clipping, [], `${label} 重要文字被裁剪：${JSON.stringify(result.clipping)}`);
    if (includePanel) {
      assert.ok(result.panelBounds, `${label} 字号设置面板未出现`);
      assert.ok(result.panelBounds.left >= -1 && result.panelBounds.right <= result.viewport + 1,
        `${label} 字号面板超出视口：${JSON.stringify(result.panelBounds)}`);
    }
  };

  try {
    await load(page);
    const initialFont = await fontState(page);

    await check('字号入口可打开关闭，放大缩小改变真实文字且不改实验', async () => {
      assert.equal(initialFont.scale, 100);
      const before = await modelState();
      await openPanel(page);
      await panel(page).getByRole('button', { name: '增大字体', exact: true }).click();
      const enlarged = await fontState(page);
      assert.ok(enlarged.scale > 100);
      assert.ok(enlarged.heading > initialFont.heading);
      assert.ok(enlarged.body > initialFont.body);
      assert.ok(enlarged.configurationLabel > initialFont.configurationLabel);
      await panel(page).getByRole('button', { name: '减小字体', exact: true }).click();
      assert.equal((await fontState(page)).scale, 100);
      assert.deepEqual(await modelState(), before);
      await closePanel(page);
    });

    await check('滑块和按钮遵守90%至150%边界，标题与正文实际缩放', async () => {
      const before = await modelState();
      await rangeKey(page, 'End');
      const largest = await fontState(page);
      assert.equal(largest.scale, 150);
      assert.equal(await page.locator('#font-size-range').inputValue(), '150');
      assert.equal(await panel(page).getByRole('button', { name: '增大字体', exact: true }).isDisabled(), true);
      assert.ok(Math.abs(largest.heading / initialFont.heading - 1.5) < 0.02);
      assert.ok(Math.abs(largest.body / initialFont.body - 1.5) < 0.02);
      await page.keyboard.press('ArrowRight');
      assert.equal((await fontState(page)).scale, 150);
      await rangeKey(page, 'Home');
      const smallest = await fontState(page);
      assert.equal(smallest.scale, 90);
      assert.equal(await panel(page).getByRole('button', { name: '减小字体', exact: true }).isDisabled(), true);
      await page.keyboard.press('ArrowLeft');
      assert.equal((await fontState(page)).scale, 90);
      assert.ok(Math.abs(smallest.heading / initialFont.heading - 0.9) < 0.02);
      assert.deepEqual(await modelState(), before);
      await closePanel(page);
    });

    await check('字号在刷新后记忆，恢复默认也会记忆', async () => {
      await rangeKey(page, 'End');
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal((await fontState(page)).scale, 150);
      assert.ok(Math.abs((await fontState(page)).heading / initialFont.heading - 1.5) < 0.02);
      await openPanel(page);
      await panel(page).getByRole('button', { name: '恢复默认字号', exact: true }).click();
      assert.equal((await fontState(page)).scale, 100);
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal((await fontState(page)).scale, 100);
      assert.equal((await fontState(page)).heading, initialFont.heading);
    });

    await check('常用字号预设允许标签与百分比之间的可访问名称空格', async () => {
      const before = await modelState();
      await openPanel(page);
      const presets = panel(page).getByRole('group', { name: '常用字号', exact: true });
      // A nested <small> may add an accessible-name space: "较大 125%".
      const larger = presets.getByRole('button', { name: /较大\s*125%/ });
      await larger.click();
      assert.equal((await fontState(page)).scale, 125);
      assert.equal(await larger.getAttribute('aria-pressed'), 'true');
      assert.ok((await fontState(page)).heading > initialFont.heading);
      await presets.getByRole('button', { name: /大号\s*150%/ }).click();
      assert.equal((await fontState(page)).scale, 150);
      await presets.getByRole('button', { name: /标准\s*100%/ }).click();
      assert.equal((await fontState(page)).scale, 100);
      assert.deepEqual(await modelState(), before);
      await closePanel(page);
    });

    await check('切换全部7个页面保留字号，不改变当前训练状态', async () => {
      await rangeKey(page, 'End');
      await closePanel(page);
      const before = await modelState();
      for (const name of views) {
        await nav(name).click();
        assert.equal((await fontState(page)).scale, 150, `${name}丢失字号设置`);
        assert.deepEqual(await modelState(), before, `${name}切换时改变了根实验`);
      }
      await nav('实验工作台').click();
    });

    await check('调整字号不解除终评冻结，不改变权重、步数或测试结果', async () => {
      await page.getByRole('button', { name: '冻结模型并评估测试集', exact: true }).click();
      const frozen = await modelState();
      assert.equal(frozen.finalized, true);
      await rangeKey(page, 'Home');
      assert.deepEqual(await modelState(), frozen);
      await rangeKey(page, 'End');
      assert.deepEqual(await modelState(), frozen);
      await closePanel(page);
      assert.equal(await page.getByRole('button', { name: '单步', exact: true }).isDisabled(), true);
    });

    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }, { width: 320, height: 740 }]) {
      await check(`${viewport.width}px下150%字号：7页面无横向溢出、顶栏重叠或重要文字裁剪`, async () => {
        await page.setViewportSize(viewport);
        await rangeKey(page, 'End');
        await assertLayout(`${viewport.width}px 字号面板`, true);
        await closePanel(page);
        const failures = [];
        for (const name of views) {
          await nav(name).click();
          try { await assertLayout(`${viewport.width}px ${name}`); }
          catch (error) { failures.push(error.message); }
        }
        assert.deepEqual(failures, [], failures.join('\n'));
      });
    }

    await check('浏览器存储不可用时仍能放大、缩小和恢复默认', async () => {
      const restrictedContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
      await restrictedContext.addInitScript(() => {
        const fail = () => { throw new DOMException('Storage disabled for UI verification.', 'SecurityError'); };
        Object.defineProperty(Storage.prototype, 'getItem', { configurable: true, value: fail });
        Object.defineProperty(Storage.prototype, 'setItem', { configurable: true, value: fail });
      });
      const restrictedPage = await restrictedContext.newPage();
      restrictedPage.setDefaultTimeout(8000);
      const restrictedErrors = [];
      restrictedPage.on('pageerror', error => restrictedErrors.push(error.message));
      try {
        await load(restrictedPage);
        const base = await fontState(restrictedPage);
        assert.equal(base.scale, 100);
        await rangeKey(restrictedPage, 'End');
        assert.equal((await fontState(restrictedPage)).scale, 150);
        assert.ok((await fontState(restrictedPage)).heading > base.heading);
        await panel(restrictedPage).getByRole('button', { name: '减小字体', exact: true }).click();
        assert.ok((await fontState(restrictedPage)).scale < 150);
        await panel(restrictedPage).getByRole('button', { name: '恢复默认字号', exact: true }).click();
        assert.equal((await fontState(restrictedPage)).scale, 100);
        assert.deepEqual(restrictedErrors, []);
      } finally { await restrictedContext.close(); }
    });

    await check('全部字号交互无页面运行时错误', async () => { assert.deepEqual(errors, []); });
  } finally {
    await browser.close();
  }
  const failed = results.filter(result => !result.passed);
  console.log(`\n${results.length - failed.length}/${results.length} font-size checks passed.`);
  if (failed.length) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
