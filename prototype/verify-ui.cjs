'use strict';

// Run against `node server.mjs` with Playwright available via NODE_PATH.
// Uses installed Chrome; it does not install or download a browser.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const baseURL = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';
const previewDir = path.join(__dirname, 'preview');
const captureScreenshots = process.env.UI_SCREENSHOTS !== '0';

(async () => {
  await fs.mkdir(previewDir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const pageErrors = [];
  const results = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  const state = () => page.evaluate(() => {
    const app = window.neuroApp;
    return {
      snapshot: app.snapshot(),
      metrics: { ...app.metrics },
      validation: { ...app.validation },
      splitInfo: JSON.parse(JSON.stringify(app.splitInfo)),
      finalized: app.finalized,
      testMetrics: app.testMetrics ? { ...app.testMetrics } : null,
      testExposure: app.testExposure,
      isRegression: app.isRegression,
      selected: { ...app.selected },
      running: app.running,
      view: app.view,
      traceStage: app.traceStage,
      functionValue: app.functionValue,
      functionDerivative: app.functionDerivative,
    };
  });
  const parameters = value => ({
    weights: value.snapshot.state.weights,
    biases: value.snapshot.state.biases,
  });
  const navigation = name => page.getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name, exact: true });
  const reset = () => page.getByRole('button', { name: '重置训练', exact: true }).click();
  const singleStep = () => page.getByRole('button', { name: '单步', exact: true }).click();
  const comparisonState = () => page.locator('.comparison-lab').evaluate(element => {
    const component = element.__vue__;
    const controller = component._comparison;
    return {
      report: JSON.parse(JSON.stringify(component.report)),
      history: JSON.parse(JSON.stringify(component.history)),
      left: { weights: controller.left.weights, biases: controller.left.biases,
        step: controller.left.stepCount, finalized: controller.left.finalized, locked: controller.left.locked },
      right: { weights: controller.right.weights, biases: controller.right.biases,
        step: controller.right.stepCount, finalized: controller.right.finalized, locked: controller.right.locked },
    };
  });
  const uploadJSON = async (filename, value) => {
    await page.locator('input[type=file]').setInputFiles({ name: filename,
      mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
  };
  const check = async (name, run) => {
    try {
      await run();
      results.push({ name, passed: true });
      console.log(`PASS ${name}`);
    } catch (error) {
      results.push({ name, passed: false, error: error.message });
      console.error(`FAIL ${name}: ${error.message}`);
    }
  };
  const assertNoOverflow = async label => {
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      html: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
    }));
    assert.ok(dimensions.html <= dimensions.viewport + 1,
      `${label}: html width ${dimensions.html} exceeds ${dimensions.viewport}`);
    assert.ok(dimensions.body <= dimensions.viewport + 1,
      `${label}: body width ${dimensions.body} exceeds ${dimensions.viewport}`);
  };

  try {
    await page.goto(baseURL, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.neuroApp?.$el));
    await page.getByRole('heading', { name: '看见神经网络如何学习', exact: true }).waitFor();
    if (captureScreenshots) await page.screenshot({ path: path.join(previewDir, 'v02-workbench.png'), fullPage: true });

    await check('Vue 初始化与真实预训练示例', async () => {
      assert.deepEqual(pageErrors, []);
      assert.equal(await page.locator('#app').getAttribute('v-cloak'), null);
      const initial = await state();
      assert.equal(initial.snapshot.formatVersion, 2);
      assert.equal(initial.snapshot.state.stepCount, 600);
      assert.equal(initial.metrics.step, 600);
      assert.deepEqual(initial.splitInfo.counts, { train: 96, validation: 32, test: 32 });
      assert.equal(initial.finalized, false);
      assert.equal(initial.testMetrics, null);
      assert.equal(initial.snapshot.state.testMetrics, null);
      assert.equal(initial.validation.step, 600);
      assert.ok(Number.isFinite(initial.validation.loss));
      assert.ok(Number.isFinite(initial.metrics.loss));
      assert.ok(initial.snapshot.history.length > 1);
      assert.notEqual(initial.snapshot.history[0].loss, initial.metrics.loss);
      assert.ok(initial.snapshot.history.every(item => item.validation &&
        item.validation.step === item.step && Number.isFinite(item.validation.loss)));
      assert.equal(initial.running, false);
      await assertNoOverflow('1440px 工作台');
      const bounds = await page.evaluate(() => ({
        panelBottom: document.querySelector('.controls-panel').getBoundingClientRect().bottom,
        footerBottom: document.querySelector('.config-footer').getBoundingClientRect().bottom,
      }));
      assert.ok(bounds.footerBottom <= bounds.panelBottom,
        `配置说明超出面板：${JSON.stringify(bounds)}`);
    });

    await check('真实训练、暂停稳定、单步 +1、重置到 0', async () => {
      const before = await state();
      await page.getByRole('button', { name: '开始训练', exact: true }).click();
      await page.waitForFunction(step => window.neuroApp.metrics.step >= step + 24,
        before.metrics.step);
      await page.getByRole('button', { name: '暂停训练', exact: true }).click();
      const paused = await state();
      assert.ok(paused.metrics.step > before.metrics.step);
      assert.notEqual(paused.metrics.loss, before.metrics.loss);
      assert.notDeepEqual(parameters(paused), parameters(before));
      await page.waitForTimeout(300);
      assert.deepEqual(await state(), paused, '暂停期间实验仍然发生变化');
      await singleStep();
      assert.equal((await state()).metrics.step, paused.metrics.step + 1);
      assert.equal((await state()).validation.step, paused.metrics.step + 1);
      await reset();
      assert.equal((await state()).metrics.step, 0);
    });

    await check('点击节点更新观测对象', async () => {
      await page.locator('.network-svg').getByRole('button', { name: '输入层神经元1', exact: true }).click();
      assert.deepEqual((await state()).selected, { layer: 0, node: 0 });
      assert.match(await page.locator('.inspector-panel').innerText(), /输入层/);
      await page.locator('.network-svg').getByRole('button', { name: '隐藏层 1神经元1', exact: true }).click();
      assert.deepEqual((await state()).selected, { layer: 1, node: 0 });
      assert.match(await page.locator('.inspector-panel').innerText(), /加权输入 z/);
      const keyboardNode = page.locator('.network-svg').getByRole('button', { name: '输入层神经元2', exact: true });
      await keyboardNode.focus();
      await page.keyboard.press('Enter');
      assert.deepEqual((await state()).selected, { layer: 0, node: 1 });
    });

    await check('激活函数和数据集变更会重置训练', async () => {
      await singleStep();
      await page.getByLabel('隐藏层激活函数', { exact: false }).selectOption('relu');
      let current = await state();
      assert.equal(current.metrics.step, 0);
      assert.equal(current.snapshot.config.activation, 'relu');
      await singleStep();
      await page.locator('#dataset-select').selectOption('xor');
      current = await state();
      assert.equal(current.metrics.step, 0);
      assert.equal(current.snapshot.config.dataset, 'xor');
    });

    await check('回归任务使用线性输出，MSE/MAE 真实训练且切换重置', async () => {
      await navigation('实验工作台').click();
      await page.locator('#dataset-select').selectOption('outliers');
      let current = await state();
      assert.equal(current.isRegression, true);
      assert.equal(current.metrics.accuracy, null);
      assert.equal(current.snapshot.config.loss, 'mse');
      assert.equal(current.metrics.step, 0);
      assert.equal(await page.locator('#loss-select').isEnabled(), true);
      await page.locator('.network-svg').getByRole('button', { name: '输出层神经元1', exact: true }).click();
      assert.match(await page.locator('.inspector-panel').innerText(), /Linear|线性/);
      const before = current;
      await singleStep();
      current = await state();
      assert.equal(current.metrics.step, 1);
      assert.notEqual(current.metrics.loss, before.metrics.loss);
      assert.notDeepEqual(parameters(current), parameters(before));
      assert.ok(Number.isFinite(current.validation.mae));
      assert.ok(Number.isFinite(current.validation.rmse));
      await page.locator('#loss-select').selectOption('mae');
      current = await state();
      assert.equal(current.snapshot.config.loss, 'mae');
      assert.equal(current.metrics.step, 0);
      await singleStep();
      assert.equal((await state()).metrics.step, 1);
      await page.locator('#dataset-select').selectOption('xor');
      assert.equal((await state()).snapshot.config.loss, 'bce');
      assert.equal(await page.locator('#loss-select').isDisabled(), true);
    });

    await check('反传阶段只读，执行更新后步数 +1 且参数变化', async () => {
      await navigation('反向传播').click();
      const before = await state();
      for (const [index, title] of ['前向计算', '计算损失', '反向求导', '参数更新'].entries()) {
        await page.locator('.trace-steps').getByRole('button', { name: new RegExp(title) }).click();
        const current = await state();
        assert.equal(current.traceStage, index);
        assert.equal(current.metrics.step, before.metrics.step);
        assert.deepEqual(parameters(current), parameters(before));
      }
      await page.getByRole('button', { name: '执行一次批量更新', exact: true }).click();
      const updated = await state();
      assert.equal(updated.metrics.step, before.metrics.step + 1);
      assert.notDeepEqual(parameters(updated), parameters(before));
    });

    await check('函数页真实数值与应用到网络', async () => {
      await navigation('函数实验').click();
      await page.locator('.function-choice').getByRole('button', { name: 'ReLU', exact: true }).click();
      await page.locator('#function-input').evaluate(element => {
        element.value = '-2';
        element.dispatchEvent(new Event('input', { bubbles: true }));
      });
      let current = await state();
      assert.equal(current.functionValue, 0);
      assert.equal(current.functionDerivative, 0);
      await page.getByRole('button', { name: '损失函数', exact: true }).click();
      await page.locator('#function-input').evaluate(element => {
        element.value = '1.5';
        element.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await page.getByRole('button', { name: 'MSE 平方误差', exact: true }).click();
      assert.equal((await state()).functionValue, 2.25);
      await page.getByRole('button', { name: 'MAE 绝对误差', exact: true }).click();
      assert.equal((await state()).functionValue, 1.5);
      await page.getByRole('button', { name: '激活函数', exact: true }).click();
      await page.locator('.function-choice').getByRole('button', { name: 'Sigmoid', exact: true }).click();
      await page.getByRole('button', { name: '应用到网络实验', exact: true }).click();
      current = await state();
      assert.equal(current.view, 'lab');
      assert.equal(current.snapshot.config.activation, 'sigmoid');
      assert.equal(current.metrics.step, 0);
    });

    await check('网络图谱与各模型模态框', async () => {
      await navigation('网络图谱').click();
      assert.equal(await page.locator('.model-card').count(), 4);
      for (const name of ['卷积神经网络', '循环神经网络', 'Transformer']) {
        const card = page.locator('.model-card').filter({
          has: page.getByRole('heading', { name, exact: true }),
        });
        await card.getByRole('button', { name: '查看结构', exact: true }).click();
        const dialog = page.getByRole('dialog', { name, exact: true });
        await dialog.waitFor();
        assert.match(await dialog.innerText(), /完整训练与反向传播不包含/);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
      }
      await page.getByRole('button', { name: '进入实验', exact: true }).click();
      assert.equal((await state()).view, 'lab');
    });

    await check('指南模态的键盘焦点、循环和 Escape 返回', async () => {
      const trigger = page.getByRole('button', { name: '使用指南', exact: true });
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: '探索指南', exact: true });
      await dialog.waitFor();
      assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true);
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.getByRole('button', { name: '开始探索', exact: true })
        .evaluate(element => element === document.activeElement), true);
      await page.keyboard.press('Tab');
      assert.equal(await dialog.getByRole('button', { name: '关闭', exact: true })
        .evaluate(element => element === document.activeElement), true);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
    });

    await check('本地保存，刷新后载入同一实验', async () => {
      await navigation('实验工作台').click();
      await singleStep();
      await singleStep();
      const saved = (await state()).snapshot;
      await page.getByRole('button', { name: '保存到本地', exact: true }).click();
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('jianwei-experiments-v2')).length), 1);
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => Boolean(window.neuroApp));
      await page.getByRole('button', { name: '本地实验', exact: true }).click();
      await page.getByRole('dialog', { name: '本地实验', exact: true })
        .getByRole('button', { name: '载入', exact: true }).click();
      assert.deepEqual((await state()).snapshot, saved);
    });

    await check('JSON 导出，再导入恢复完整状态', async () => {
      await navigation('实验工作台').click();
      const before = (await state()).snapshot;
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: '导出实验', exact: true }).click();
      const download = await downloadPromise;
      const buffer = await fs.readFile(await download.path());
      assert.deepEqual(JSON.parse(buffer.toString('utf8')), before);
      await reset();
      assert.equal((await state()).metrics.step, 0);
      const chooserPromise = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: '导入', exact: true }).click();
      const chooser = await chooserPromise;
      await chooser.setFiles({ name: 'roundtrip.json', mimeType: 'application/json', buffer });
      await page.getByRole('status').filter({ hasText: '实验已导入' }).waitFor();
      assert.deepEqual((await state()).snapshot, before);
    });

    await check('语法错误和参数非法的 JSON 不破坏实验', async () => {
      await navigation('实验工作台').click();
      const before = (await state()).snapshot;
      for (const [filename, contents, message] of [
        ['broken.json', '{invalid-json', '无法读取 JSON'],
        ['wrong-schema.json', JSON.stringify({ format: 'unknown', config: {} }), '实验文件不兼容'],
      ]) {
        await page.locator('input[type=file]').setInputFiles({
          name: filename,
          mimeType: 'application/json',
          buffer: Buffer.from(contents),
        });
        await page.getByRole('status').filter({ hasText: message }).waitFor();
        assert.deepEqual((await state()).snapshot, before);
      }
    });

    await check('最终测试冻结模型，本地和 JSON 恢复保持锁定，提示重复查看', async () => {
      await navigation('实验工作台').click();
      await page.locator('#dataset-select').selectOption('circle');
      await singleStep();
      const before = await state();
      assert.equal(before.finalized, false);
      assert.equal(before.testMetrics, null);
      assert.equal(await page.locator('.test-results').count(), 0);
      await page.getByRole('button', { name: '冻结模型并评估测试集', exact: true }).click();
      const frozen = await state();
      assert.equal(frozen.finalized, true);
      assert.equal(frozen.snapshot.state.finalized, true);
      assert.equal(frozen.testMetrics.step, before.metrics.step);
      assert.ok(Number.isFinite(frozen.testMetrics.loss));
      assert.deepEqual(parameters(frozen), parameters(before));
      assert.equal(await page.getByRole('button', { name: '单步', exact: true }).isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: '开始训练', exact: true }).isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: '冻结模型并评估测试集', exact: true }).count(), 0);
      const exposures = frozen.testExposure;
      assert.ok(exposures >= 1);
      await page.getByRole('button', { name: '保存到本地', exact: true }).click();
      await reset();
      assert.equal((await state()).finalized, false);
      assert.equal((await state()).testMetrics, null);
      assert.match(await page.locator('.exposure-note').innerText(), /此前已查看|不能再将它视为未见测试/);
      await page.getByRole('button', { name: '本地实验', exact: true }).click();
      await page.getByRole('dialog', { name: '本地实验', exact: true })
        .getByRole('button', { name: '载入', exact: true }).first().click();
      let restored = await state();
      assert.equal(restored.finalized, true);
      assert.deepEqual(restored.snapshot, frozen.snapshot);
      assert.equal(restored.testExposure, exposures);
      await reset();
      await uploadJSON('frozen-v2.json', frozen.snapshot);
      await page.getByRole('status').filter({ hasText: '已导入冻结模型' }).waitFor();
      restored = await state();
      assert.equal(restored.finalized, true);
      assert.deepEqual(restored.testMetrics, frozen.testMetrics);
      assert.equal(restored.testExposure, exposures, '恢复同一个冻结状态不能重复累计测试查看');
      assert.equal(await page.getByRole('button', { name: '单步', exact: true }).isDisabled(), true);
      await navigation('反向传播').click();
      await page.locator('.trace-steps').getByRole('button', { name: /参数更新/ }).click();
      assert.equal(await page.getByRole('button', { name: '执行一次批量更新', exact: true }).isDisabled(), true);
      await navigation('实验工作台').click();
      await reset();
      await singleStep();
      await page.getByRole('button', { name: '冻结模型并评估测试集', exact: true }).click();
      assert.equal((await state()).testExposure, exposures + 1);
      assert.match(await page.locator('.exposure-note').innerText(), /重复测试探索|新的未见测试证据/);
      await reset();
    });

    await check('7 个案例可展开，按指定条件启动工作台、反传、对照和 CFD', async () => {
      await navigation('案例库').click();
      assert.equal(await page.locator('.case-library .lv-case').count(), 7);
      if (captureScreenshots) await page.screenshot({ path: path.join(previewDir, 'v02-cases.png'), fullPage: true });
      const cases = await page.evaluate(() => JSON.parse(JSON.stringify(window.ExperimentSuite.cases)));
      for (const item of cases) {
        await navigation('案例库').click();
        const card = page.locator('.lv-case').filter({ has: page.getByRole('heading', { name: item.title, exact: true }) });
        const details = card.getByRole('button', { name: '操作与边界', exact: true });
        await details.click();
        assert.equal(await card.getByRole('button', { name: '收起说明', exact: true }).getAttribute('aria-expanded'), 'true');
        assert.match(await card.locator('.lv-case-detail').innerText(), /适用边界/);
        await card.getByRole('button', { name: '打开案例', exact: true }).click();
        assert.equal((await state()).view, item.view);
        if (item.view === 'compare') {
          const current = await comparisonState();
          assert.equal(current.report.plan.baseConfig.dataset, item.config.dataset);
          assert.equal(current.report.factor, item.comparison.factor);
          assert.equal(current.report.step, 0);
        } else if (item.view === 'cfd') {
          assert.equal(await page.locator('.cfd-flow').isVisible(), true);
        } else {
          const current = await state();
          assert.equal(current.snapshot.config.dataset, item.config.dataset);
          assert.deepEqual(current.snapshot.config.hidden, item.config.hidden);
          assert.equal(current.metrics.step, 0);
        }
      }
    });

    await check('对照只改一个因素，同步步数与暂停，MSE/MAE 使用共同验证指标', async () => {
      await navigation('对照实验').click();
      const lab = page.locator('.comparison-lab');
      await lab.getByRole('combobox', { name: /唯一改变的条件/ }).selectOption('activation');
      await lab.getByRole('combobox', { name: /数据集/ }).selectOption('circle');
      let current = await comparisonState();
      assert.equal(current.report.step, 0);
      assert.equal(current.report.finalEvaluation, null);
      assert.deepEqual(current.left.weights, current.right.weights);
      assert.deepEqual(current.left.biases, current.right.biases);
      const leftConfig = { ...current.report.left.config }, rightConfig = { ...current.report.right.config };
      delete leftConfig.activation;
      delete rightConfig.activation;
      assert.deepEqual(leftConfig, rightConfig);
      assert.deepEqual(current.report.commonMetrics.map(metric => metric.key), ['valAccuracy', 'valBCE']);
      await lab.getByRole('button', { name: '同步单步', exact: true }).click();
      current = await comparisonState();
      assert.equal(current.left.step, 1);
      assert.equal(current.right.step, 1);
      await lab.getByRole('button', { name: '同步运行', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('.comparison-lab').__vue__.report.step >= 11);
      await lab.getByRole('button', { name: '暂停两侧', exact: true }).click();
      const paused = await comparisonState();
      await page.waitForTimeout(200);
      assert.deepEqual(await comparisonState(), paused);
      if (captureScreenshots) await page.screenshot({ path: path.join(previewDir, 'v02-compare.png'), fullPage: true });
      await lab.getByRole('combobox', { name: /唯一改变的条件/ }).selectOption('loss');
      current = await comparisonState();
      assert.equal(current.report.plan.task, 'regression');
      assert.equal(current.report.plan.baseConfig.dataset, 'outliers');
      assert.equal(current.report.step, 0);
      assert.deepEqual(current.report.commonMetrics.map(metric => metric.key), ['valMAE', 'valRMSE']);
      assert.deepEqual(current.left.weights, current.right.weights);
      assert.equal(current.report.left.config.loss, 'mse');
      assert.equal(current.report.right.config.loss, 'mae');
      assert.match(await lab.locator('.lv-score-list').first().innerText(), /验证 MAE/);
      assert.match(await lab.locator('.lv-score-list').first().innerText(), /验证 RMSE/);
      assert.match(await lab.innerText(), /原始训练损失不跨侧排名/);
      await lab.getByRole('button', { name: '同步单步', exact: true }).click();
      current = await comparisonState();
      assert.equal(current.report.step, 1);
      assert.equal(current.left.step, current.right.step);
    });

    await check('对照先选后测，仅所选侧终评，冻结双侧并保留复用提醒', async () => {
      const lab = page.locator('.comparison-lab');
      const finalize = lab.getByRole('button', { name: '锁定所选一侧并测试一次', exact: true });
      assert.equal(await finalize.isDisabled(), true);
      const before = await comparisonState();
      assert.equal(before.report.selection, null);
      assert.equal(before.report.finalEvaluation, null);
      assert.equal(await lab.locator('.lv-final-result').count(), 0);
      await lab.getByRole('button', { name: '选择 B', exact: true }).click();
      assert.equal(await finalize.isEnabled(), true);
      await finalize.click();
      const after = await comparisonState();
      assert.equal(after.report.status, 'finalized');
      assert.equal(after.report.selection.side, 'right');
      assert.equal(after.report.selection.step, before.report.step);
      assert.deepEqual(after.report.selection.validation, before.report.right.metrics.validation);
      assert.equal(after.report.finalEvaluation.side, 'right');
      assert.equal(after.left.finalized, false);
      assert.equal(after.right.finalized, true);
      assert.equal(after.left.locked, true);
      assert.equal(after.right.locked, true);
      assert.equal(Object.hasOwn(after.report.left.metrics, 'test'), false);
      assert.equal(Object.hasOwn(after.report.right.metrics, 'test'), false);
      assert.equal(await lab.getByRole('button', { name: '同步单步', exact: true }).isDisabled(), true);
      assert.equal(await lab.getByRole('combobox', { name: /唯一改变的条件/ }).isDisabled(), true);
      assert.match(await lab.locator('.lv-final-result').innerText(), /已选择 B/);
      assert.equal(await lab.getByRole('button', { name: '选择 A', exact: true }).count(), 0);
      await lab.getByRole('button', { name: '新建同条件实验', exact: true }).click();
      const resetState = await comparisonState();
      assert.equal(resetState.report.step, 0);
      assert.equal(resetState.report.status, 'exploring');
      assert.equal(resetState.report.finalEvaluation, null);
      assert.ok(resetState.report.testExposureCount >= 1);
      assert.match(await lab.locator('.lv-exposure-warning').innerText(), /不能将本轮测试当作未见数据/);
    });

    await check('CFD 来源、工况隔离、训练入口与损失对照真实连接', async () => {
      await navigation('CFD 代理模型').click();
      const flow = page.locator('.cfd-flow');
      assert.match(await flow.innerText(), /中心差分/);
      assert.match(await flow.innerText(), /非通用|不是通用/);
      const conditions = flow.getByRole('combobox', { name: /选择压力梯度工况/ });
      await conditions.waitFor();
      const options = await conditions.locator('option').allTextContents();
      assert.equal(options.length, 10);
      assert.ok(options.every(text => !text.includes('测试')));
      assert.ok(options.some(text => text.includes('训练')));
      assert.ok(options.some(text => text.includes('验证')));
      if (captureScreenshots) await page.screenshot({ path: path.join(previewDir, 'v02-cfd.png'), fullPage: true });
      const initialPath = await flow.locator('.lv-analytic-line').getAttribute('d');
      await conditions.selectOption('0');
      assert.notEqual(await flow.locator('.lv-analytic-line').getAttribute('d'), initialPath);
      await flow.getByRole('button', { name: '进入流动代理训练', exact: true }).click();
      let current = await state();
      assert.equal(current.view, 'lab');
      assert.equal(current.snapshot.config.dataset, 'cfd');
      assert.equal(current.isRegression, true);
      assert.deepEqual(current.splitInfo.counts, { train: 168, validation: 42, test: 42 });
      assert.equal(current.testMetrics, null);
      assert.equal(current.metrics.step, 0);
      assert.equal(await page.locator('#plot-condition option').count(), 10);
      await singleStep();
      assert.equal((await state()).metrics.step, 1);
      const displayedCondition = await page.locator('#plot-condition').inputValue();
      const selectedLabel = await page.locator('#plot-condition option:checked').innerText();
      const beforeFinal = await state();
      await page.getByRole('button', { name: '冻结模型并评估测试集', exact: true }).click();
      const frozen = await state();
      assert.equal(frozen.finalized, true);
      assert.equal(frozen.testMetrics.step, beforeFinal.metrics.step);
      assert.deepEqual(parameters(frozen), parameters(beforeFinal));
      assert.equal(await page.locator('#plot-condition option').count(), 12);
      const plotOptions = await page.locator('#plot-condition option').allTextContents();
      assert.equal(plotOptions.filter(text => text.includes('测试')).length, 2);
      assert.equal(await page.locator('#plot-condition option:checked').innerText(), selectedLabel,
        `终评前显示工况 ${displayedCondition} 不应被索引插入改变`);
      const testValue = await page.locator('#plot-condition option').filter({ hasText: '测试' }).first().getAttribute('value');
      await page.locator('#plot-condition').selectOption(testValue);
      assert.match(await page.locator('.decision-panel').innerText(), /橙边：最终测试/);
      assert.equal(await page.getByRole('button', { name: '单步', exact: true }).isDisabled(), true);
      await navigation('CFD 代理模型').click();
      await page.locator('.cfd-flow').getByRole('button', { name: '比较 MSE 与 MAE', exact: true }).click();
      const comparison = await comparisonState();
      assert.equal(comparison.report.plan.baseConfig.dataset, 'cfd');
      assert.equal(comparison.report.factor, 'loss');
      assert.deepEqual(comparison.report.commonMetrics.map(metric => metric.key), ['valMAE', 'valRMSE']);
      assert.equal(comparison.report.finalEvaluation, null);
    });

    await check('390px 所有页面无水平溢出及移动截图', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      for (const name of ['实验工作台', '反向传播', '函数实验', '网络图谱', '案例库', '对照实验', 'CFD 代理模型']) {
        await navigation(name).click();
        await assertNoOverflow(`390px ${name}`);
      }
      await navigation('实验工作台').click();
      if (captureScreenshots) {
        // Match the desktop's default experiment, rather than the mutated test fixture.
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForFunction(() => Boolean(window.neuroApp?.$el));
        await assertNoOverflow('390px 默认工作台');
        await page.screenshot({ path: path.join(previewDir, 'v02-mobile.png'), fullPage: true });
      }
    });

    await check('全部交互结束后无页面运行时错误', async () => {
      assert.deepEqual(pageErrors, []);
    });
  } finally {
    await browser.close();
  }
  const failures = results.filter(result => !result.passed);
  console.log(`\n${results.length - failures.length}/${results.length} checks passed.`);
  if (failures.length) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
