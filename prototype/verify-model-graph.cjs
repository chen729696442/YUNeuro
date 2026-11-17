'use strict';

// 核验真实计算值与绘图标记的对应关系，避免把步数文字或截图变化当作学习证据。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const baseURL = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';

const clone = value => JSON.parse(JSON.stringify(value));
const edgeKey = edge => edge.source + '>' + edge.target;
const close = (actual, expected, label) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)),
  label + '：实际 ' + actual + '，期望 ' + expected
);

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const scope = page.locator('.mw-workbench');
  let checks = 0;

  const state = () => scope.evaluate(element => {
    const component = element.__vue__;
    return JSON.parse(JSON.stringify({
      id: component.activeId,
      step: component.train.step,
      sample: component.sampleIndex,
      running: component.running,
      frozen: component.frozen,
      selectedNode: component.nodeId,
      graphMode: component.graphMode,
      graph: component.graph,
      visual: component.graphVisual,
      checkpoint: component._session.checkpoint()
    }));
  });
  const ready = id => page.waitForFunction(expected => {
    const component = document.querySelector('.mw-workbench')?.__vue__;
    return component && component.activeId === expected && !component.busy && !component.computing && component.graphVisual;
  }, id);
  const select = async id => {
    await scope.getByLabel('选择训练模型', { exact: true }).selectOption(id);
    await ready(id);
  };
  const pass = label => { checks++; console.log('通过：' + label); };

  try {
    await page.goto(baseURL + '/#models', { waitUntil: 'networkidle' });
    await ready('mlp');

    for (const id of ['mlp', 'cnn', 'lstm', 'transformer', 'pinn']) {
      await select(id);
      await scope.getByLabel('计算图观察方式', { exact: true }).selectOption('response');
      const before = await state();
      assert.equal(before.running, false);
      assert.equal(before.visual.changeReady, false, id + ' 首次载入不能使用其他实验的变化基线');
      const beforeNodes = new Map(before.graph.nodes.map(node => [node.id, node]));
      const beforeMarks = new Map(before.visual.nodes.map(node => [node.id, node]));
      for (const node of before.graph.nodes) close(beforeMarks.get(node.id)?.value, node.value, id + ' 初始节点真实值');

      await scope.getByRole('button', { name: '单次更新', exact: true }).click();
      await page.waitForFunction(expected => {
        const component = document.querySelector('.mw-workbench')?.__vue__;
        return component && component.train.step === expected && !component.computing;
      }, before.step + 1);
      const after = await state();
      assert.notDeepEqual(after.checkpoint, before.checkpoint);
      const inputLayer = Math.min(...after.graph.nodes.map(node => node.layer));
      const changed = after.graph.nodes.filter(node => node.layer > inputLayer && node.value !== beforeNodes.get(node.id)?.value);
      assert.ok(changed.length > 0, id + ' 更新后至少有一个非输入节点真实变化');
      const afterMarks = new Map(after.visual.nodes.map(node => [node.id, node]));
      assert.ok(changed.some(node => {
        const old = beforeMarks.get(node.id), current = afterMarks.get(node.id);
        return old && current && (old.fill !== current.fill || old.radius !== current.radius);
      }), id + ' 真实响应幅度变化必须改变节点颜色或尺寸');
      for (const node of after.graph.nodes) close(afterMarks.get(node.id)?.value, node.value, id + ' 更新后节点真实值');
      pass(id + ' 真实响应幅度驱动可见标记，拓扑无需改变');

      await scope.getByLabel('计算图观察方式', { exact: true }).selectOption('change');
      const difference = await state();
      assert.equal(difference.visual.changeReady, true);
      assert.deepEqual(difference.checkpoint, after.checkpoint, id + ' 切换观察方式不执行训练');
      const deltaNodes = new Map(difference.visual.nodes.map(node => [node.id, node]));
      for (const node of after.graph.nodes) {
        close(deltaNodes.get(node.id)?.delta, node.value - beforeNodes.get(node.id).value, id + ' 同一样本的真实响应差');
      }
      const oldEdges = new Map(before.graph.edges.map(edge => [edgeKey(edge), edge]));
      const edgeMarks = new Map(difference.visual.edges.map(edge => [edgeKey(edge), edge]));
      for (const edge of after.graph.edges) {
        const marker = edgeMarks.get(edgeKey(edge));
        assert.ok(marker, id + ' 每条结构边均有绘图标记');
        if (edge.kind === 'structure' || !Number.isFinite(edge.weight)) {
          assert.ok(marker.delta === null || marker.delta === undefined, id + ' 结构关系不能被标为参数变化');
        } else {
          close(marker.value, edge.weight, id + ' 连接数值来自真实权重或声明的聚合量');
          const previous = oldEdges.get(edgeKey(edge));
          close(marker.delta, edge.weight - previous.weight, id + ' 真实连接变化量');
        }
      }
      pass(id + ' 更新差值采用同样本基线，结构边不冒充可学习权重');

      const parameters = clone(difference.checkpoint);
      await scope.getByLabel('观察训练样本', { exact: true }).selectOption('1');
      const otherSample = await state();
      assert.equal(otherSample.sample, 1);
      assert.equal(otherSample.visual.changeReady, false, id + ' 换样本须清除参数更新比较基线');
      assert.deepEqual(otherSample.checkpoint, parameters, id + ' 观察其他样本不更新参数');
      assert.ok(otherSample.visual.nodes.every(node => node.delta === null || node.delta === undefined));
      await scope.getByRole('button', { name: '三维', exact: true }).click();
      await scope.getByRole('button', { name: '向左旋转三维结构', exact: true }).click();
      await scope.getByRole('button', { name: '二维', exact: true }).click();
      assert.deepEqual((await state()).checkpoint, parameters, id + ' 维度与相机切换均只读');
      const target = await scope.evaluate(element => {
        const component = element.__vue__;
        const entries = Array.from(component._graphPositions.entries());
        const candidate = entries.find(([id]) => id !== component.nodeId);
        return candidate && { id: candidate[0], x: candidate[1].x, y: candidate[1].y };
      });
      assert.ok(target, id + ' 画布提供实际节点命中坐标');
      await scope.locator('.mw-network-canvas').click({ position: { x: target.x, y: target.y } });
      assert.equal((await state()).selectedNode, target.id, id + ' 点击真实绘图节点可更新检查对象');
      assert.deepEqual((await state()).checkpoint, parameters);
      // 换样本后首次更新必须重新建立同样本基线，不能复用先前样本的激活值。
      const freshBefore = await state();
      await scope.getByRole('button', { name: '单次更新', exact: true }).click();
      await page.waitForFunction(expected => {
        const component = document.querySelector('.mw-workbench')?.__vue__;
        return component && component.train.step === expected && !component.computing;
      }, freshBefore.step + 1);
      const freshAfter = await state();
      assert.equal(freshAfter.visual.changeReady, true);
      const freshNodes = new Map(freshBefore.graph.nodes.map(node => [node.id, node.value]));
      for (const node of freshAfter.visual.nodes) close(node.delta, node.value - freshNodes.get(node.id), id + ' 新样本重建的更新基线');
      pass(id + ' 换样本、二维三维与节点点击不改变训练状态');

      const paused = await state();
      await page.waitForTimeout(180);
      assert.deepEqual((await state()).checkpoint, paused.checkpoint, id + ' 暂停后没有后台参数更新');
      assert.deepEqual((await state()).visual, paused.visual, id + ' 暂停后没有虚构响应或流动变化');
      await scope.getByRole('button', { name: '冻结并最终评估', exact: true }).click();
      await scope.getByRole('button', { name: '确认冻结', exact: true }).click();
      await page.waitForFunction(() => {
        const component = document.querySelector('.mw-workbench')?.__vue__;
        return component && component.frozen && !component.busy;
      });
      const frozen = await state();
      await page.waitForTimeout(180);
      assert.deepEqual((await state()).checkpoint, frozen.checkpoint, id + ' 冻结参数稳定');
      assert.deepEqual((await state()).visual, frozen.visual, id + ' 冻结后不制造学习变化');
      assert.equal(await scope.getByRole('button', { name: '单次更新', exact: true }).isDisabled(), true);
      pass(id + ' 暂停与冻结后计算图保持稳定');
    }

    assert.deepEqual(errors, [], '浏览器无运行时错误');
    fs.mkdirSync(path.join(__dirname, '../.local'), { recursive: true });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(__dirname, '../.local/graph-dynamic.png'), fullPage: true });
    console.log('动态计算图检查 ' + checks + '/' + checks + ' 通过。');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
