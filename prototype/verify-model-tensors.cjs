'use strict';

// 核验热力图直接使用真实张量和同样本更新差，不以截图颜色或步数文字代替计算证据。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';
const close = (actual, expected, label) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)),
  label + '：实际 ' + actual + '，期望 ' + expected
);
const format = value => Math.abs(value) > 0 && Math.abs(value) < .001 ? value.toExponential(2) : value.toFixed(4);
const detailFormat = value => value === 0 ? '0' : Math.abs(value) < .001 ? value.toExponential(6) : Number(value.toPrecision(8)).toString();

function checkPooling(tensors, label) {
  for (const channel of [1, 2]) {
    const map = tensors.find(tensor => tensor.label === '特征图 ' + channel).values;
    const pool = tensors.find(tensor => tensor.label === '池化结果 ' + channel).values;
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
      const index = y * 12 + x * 2;
      close(pool[y * 3 + x], (map[index] + map[index + 1] + map[index + 6] + map[index + 7]) / 4, label + ' 通道 ' + channel + ' 的 2×2 平均池化');
    }
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const scope = page.locator('.mw-workbench');
  let checks = 0;
  const pass = label => { checks++; console.log('通过：' + label); };
  const ready = () => page.waitForFunction(() => {
    const c = document.querySelector('.mw-workbench')?.__vue__;
    return c?.activeId && !c.busy && !c.computing;
  });
  const state = () => scope.evaluate(element => {
    const c = element.__vue__;
    return JSON.parse(JSON.stringify({
      model: c.activeId, sample: c.sampleIndex, step: c.train.step, running: c.running, frozen: c.frozen,
      tensorIndex: c.tensorIndex, tensorMode: c.tensorMode, cellIndex: c.tensorCellIndex,
      tensor: c.tensor, tensors: c.tensors, visual: c.tensorVisual, selected: c.selectedTensorCell,
      checkpoint: c._session.checkpoint(), view: c.envelope().view
    }));
  });
  const selectModel = async id => {
    await scope.getByLabel('选择训练模型', { exact: true }).selectOption(id);
    await ready();
    assert.equal((await state()).model, id);
  };
  const selectTensor = async label => {
    await scope.getByLabel('选择观察张量', { exact: true }).selectOption({ label });
    await page.waitForFunction(label => document.querySelector('.mw-workbench').__vue__.tensor?.label === label, label);
    return state();
  };
  const update = async () => {
    const step = (await state()).step;
    await scope.getByRole('button', { name: '单次更新', exact: true }).click();
    await page.waitForFunction(step => {
      const c = document.querySelector('.mw-workbench').__vue__;
      return c.train.step === step + 1 && !c.computing;
    }, step);
    return state();
  };
  const drawnLabels = () => scope.evaluate(element => {
    const c = element.__vue__, canvas = c.$refs.tensor, context = canvas.getContext('2d');
    const original = context.fillText, labels = [];
    context.fillText = function (text, ...args) { labels.push(String(text)); return original.call(this, text, ...args); };
    try { c.drawTensor(); } finally { context.fillText = original; }
    return labels;
  });
  const downloadFile = async () => {
    const pending = page.waitForEvent('download');
    await scope.getByRole('button', { name: '导出 JSON', exact: true }).click();
    const chunks = [];
    for await (const chunk of await (await pending).createReadStream()) chunks.push(chunk);
    return Buffer.concat(chunks);
  };

  try {
    await page.goto(base + '/#models', { waitUntil: 'networkidle' });
    await ready();
    await selectModel('cnn');
    await scope.getByLabel('学习率', { exact: true }).fill('0.001');
    await scope.getByRole('button', { name: '应用配置并新建实验', exact: true }).click();
    await ready();
    assert.equal((await state()).tensorMode, 'response');
    await selectTensor('池化结果 1');
    const before = await state();
    assert.equal(before.visual.changeReady, false);
    checkPooling(before.tensors, '更新前');
    const originalTensors = new Map(before.tensors.map(tensor => [tensor.label, tensor]));
    const after = await update();
    checkPooling(after.tensors, '更新后');
    assert.notDeepEqual(after.checkpoint, before.checkpoint, '单次更新确实改变参数');
    pass('CNN 更新前后池化数值等于真实特征图的 2×2 均值');

    for (const label of ['池化结果 1', '池化结果 2']) {
      await selectTensor(label);
      await scope.getByLabel('张量观察方式', { exact: true }).selectOption('response');
      const response = await state();
      const oldValues = originalTensors.get(label).values;
      assert.ok(response.tensor.values.some((value, index) => value !== oldValues[index]), label + ' 实际存在微小变化');
      assert.deepEqual(response.tensor.values.map(value => value.toFixed(1)), oldValues.map(value => value.toFixed(1)), label + ' 复现旧一位小数掩盖变化的触发条件');
      assert.deepEqual(response.visual.values, response.tensor.values, label + ' 当前值来自真实张量');
      const labels = await drawnLabels();
      for (const cell of response.visual.cells) {
        close(cell.value, response.tensor.values[cell.index], label + ' 当前单元格数值');
        close(cell.previousValue, oldValues[cell.index], label + ' 保留实际更新前数值');
        close(cell.displayValue, cell.value, label + ' 响应模式显示当前值');
        assert.ok(labels.includes(format(cell.value)), label + ' 画布显示四位小数或科学记数，不再只显示一位小数');
      }
      await scope.getByLabel('张量观察方式', { exact: true }).selectOption('change');
      const difference = await state();
      assert.equal(difference.visual.mode, 'change');
      assert.equal(difference.visual.changeReady, true);
      assert.deepEqual(difference.checkpoint, response.checkpoint, '切换张量模式不执行训练');
      const deltaLabels = await drawnLabels();
      const expectedDeltas = response.tensor.values.map((value, index) => value - oldValues[index]);
      close(difference.visual.maxAbsDelta, Math.max(...expectedDeltas.map(Math.abs)), label + ' 最大差量');
      assert.ok(difference.visual.maxAbsDelta > 0 && difference.visual.maxAbsDelta < .001, label + ' 核验的是小于千分之一的实际变化');
      for (const cell of difference.visual.cells) {
        close(cell.delta, expectedDeltas[cell.index], label + ' 同一样本单次更新差量');
        close(cell.displayValue, cell.delta, label + ' 变化模式绘制差量');
        assert.ok(deltaLabels.some(text => text.replace(/^Δ\s*/, '') === format(cell.delta)), label + ' 微小非零变化在画布标签中可读');
      }
      assert.ok(difference.visual.cells.some(cell => cell.delta !== 0 && cell.fill !== 'transparent'));
      pass(label + ' 一位小数相同仍能查看精确当前值和真实微小差量');
    }

    await selectTensor('输入图像');
    const input = await state();
    assert.equal(input.visual.changeReady, true);
    assert.ok(input.visual.cells.every(cell => cell.delta === 0 && cell.displayValue === 0), '固定样本输入差量严格为零，不制造变化');
    assert.deepEqual(input.visual.values, input.tensor.values);
    await selectTensor('卷积核 1');
    const kernel = await state();
    assert.ok(kernel.visual.cells.some(cell => cell.delta !== 0), '卷积参数存在真实变化');
    for (const cell of kernel.visual.cells) close(cell.delta, cell.value - originalTensors.get('卷积核 1').values[cell.index], '卷积核真实参数差量');
    pass('输入保持零差量，卷积核按真实参数差量显示');

    // 单元格点击位置由真实绘图几何给出；后续方向键只改变检查对象。
    await selectTensor('池化结果 1');
    const beforeCell = await state();
    const target = await scope.evaluate(element => {
      const c = element.__vue__, positions = c._tensorPositions;
      const entries = positions instanceof Map ? Array.from(positions.values()) : positions;
      return entries && entries.find(cell => cell.index === 4);
    });
    assert.ok(target, '画布提供单元格的实际命中坐标');
    await scope.locator('.mw-tensor-canvas').click({ position: { x: target.x + target.width / 2, y: target.y + target.height / 2 } });
    const clicked = await state();
    assert.equal(clicked.cellIndex, 4);
    close(clicked.selected.value, clicked.tensor.values[4], '点击选中实际单元格当前值');
    close(clicked.selected.previousValue, originalTensors.get('池化结果 1').values[4], '点击选中单元格的真实更新前数值');
    close(clicked.selected.delta, clicked.tensor.values[4] - originalTensors.get('池化结果 1').values[4], '点击选中单元格的真实差量');
    for (const [testId, value] of [
      ['tensor-cell-current', clicked.selected.value],
      ['tensor-cell-before', clicked.selected.previousValue],
      ['tensor-cell-delta', clicked.selected.delta]
    ]) assert.equal((await scope.getByTestId(testId).textContent()).trim(), detailFormat(value), '明细提供更多有效位的真实当前值／更新前／差量');
    await scope.locator('.mw-tensor-canvas').press('ArrowRight');
    assert.equal((await state()).cellIndex, 5);
    await scope.locator('.mw-tensor-canvas').press('ArrowDown');
    assert.equal((await state()).cellIndex, 8);
    await scope.locator('.mw-tensor-canvas').press('ArrowLeft');
    assert.equal((await state()).cellIndex, 7);
    await scope.locator('.mw-tensor-canvas').press('ArrowUp');
    assert.equal((await state()).cellIndex, 4);
    assert.deepEqual((await state()).checkpoint, beforeCell.checkpoint, '点击和方向键不会改变参数');
    pass('热力图点击与四方向键选择真实单元格，检查过程不更新参数');

    const file = await downloadFile();
    const exported = JSON.parse(file);
    assert.equal(exported.view.tensorMode, 'change');
    assert.equal(exported.view.tensorCellIndex, 4);
    assert.equal(Object.hasOwn(exported, 'tensorBefore'), false);
    assert.equal(Object.hasOwn(exported, '_tensorBefore'), false);
    const beforeSample = await state();
    await scope.getByLabel('观察训练样本', { exact: true }).selectOption('1');
    const otherSample = await state();
    assert.equal(otherSample.visual.changeReady, false);
    assert.equal(otherSample.visual.mode, 'response', '换样本后无基线，回落真实当前值');
    assert.ok(otherSample.visual.cells.every(cell => cell.delta === null));
    assert.deepEqual(otherSample.checkpoint, beforeSample.checkpoint);
    const freshBefore = await state();
    const freshAfter = await update();
    assert.equal(freshAfter.visual.changeReady, true);
    for (const cell of freshAfter.visual.cells) close(cell.delta, cell.value - freshBefore.tensor.values[cell.index], '新样本重新建立同样本基线');
    pass('换样本清除旧差量，下一次更新使用新样本的真实基线');

    await scope.locator('input[type=file]').setInputFiles({ name: 'tensor-view.json', mimeType: 'application/json', buffer: file });
    await ready();
    const imported = await state();
    assert.deepEqual(imported.checkpoint, beforeSample.checkpoint);
    assert.equal(imported.sample, beforeSample.sample);
    assert.equal(imported.tensorMode, 'change');
    assert.equal(imported.cellIndex, 4);
    assert.equal(imported.visual.changeReady, false, 'JSON 不恢复已经失去计算上下文的差值基线');
    await selectModel('lstm');
    assert.equal((await state()).visual.changeReady, false);
    await selectModel('cnn');
    const modelRestored = await state();
    assert.deepEqual(modelRestored.checkpoint, imported.checkpoint);
    assert.equal(modelRestored.cellIndex, 4);
    assert.equal(modelRestored.tensorMode, 'change');
    assert.equal(modelRestored.visual.changeReady, false);
    await page.reload({ waitUntil: 'networkidle' });
    await ready();
    await selectModel('cnn');
    assert.equal((await state()).cellIndex, 4);
    assert.equal((await state()).tensorMode, 'change');
    assert.equal((await state()).visual.changeReady, false);
    pass('JSON、模型切换和刷新恢复观察方式与格子位置，但不恢复旧差值基线');

    await update();
    const paused = await state();
    await page.waitForTimeout(180);
    assert.deepEqual((await state()).visual, paused.visual, '暂停不制造热力图变化');
    assert.deepEqual((await state()).checkpoint, paused.checkpoint);
    await scope.getByRole('button', { name: '冻结并最终评估', exact: true }).click();
    await scope.getByRole('button', { name: '确认冻结', exact: true }).click();
    await ready();
    const frozen = await state();
    assert.equal(frozen.frozen, true);
    await page.waitForTimeout(180);
    assert.deepEqual((await state()).visual, frozen.visual, '冻结后无虚构数值动画');
    assert.deepEqual((await state()).checkpoint, frozen.checkpoint);
    pass('暂停和冻结后数值、差量与热力图保持稳定');

    await scope.getByRole('button', { name: '应用配置并新建实验', exact: true }).click();
    await ready();
    const reset = await state();
    assert.equal(reset.step, 0);
    assert.equal(reset.frozen, false);
    assert.equal(reset.tensorMode, 'change');
    assert.equal(reset.cellIndex, 4);
    assert.equal(reset.visual.changeReady, false);
    pass('重新配置保留张量观察选择，并清除旧实验差值基线');

    assert.deepEqual(errors, [], '张量观察无浏览器运行错误');
    console.log('张量观察检查 ' + checks + '/' + checks + ' 通过。');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
