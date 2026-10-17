'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Engine = require('./engine.js');
const Suite = require('./experiments.js');
const clone = value => JSON.parse(JSON.stringify(value));
const same = (actual, expected) => assert.deepEqual(clone(actual), clone(expected));
let passed = 0;
function check(name, action) { action(); passed++; console.log(`PASS ${name}`); }
function create(baseConfig = {}, factor = 'activation', leftValue = 'tanh', rightValue = 'relu') {
  return Suite.createComparison({ baseConfig, factor, leftValue, rightValue });
}
function observeRestoration(action) {
  const originalCreate = Engine.create;
  const calls = { step: 0, finalize: 0, test: 0 };
  Engine.create = config => {
    const engine = originalCreate(config);
    const step = engine.step, finalize = engine.finalize, metrics = engine.metrics;
    engine.step = (...args) => { calls.step++; return step(...args); };
    engine.finalize = (...args) => { calls.finalize++; return finalize(...args); };
    engine.metrics = split => { if (split === 'test') calls.test++; return metrics(split); };
    return engine;
  };
  try { action(calls); } finally { Engine.create = originalCreate; }
}

check('初始对照可以 JSON 往返恢复，保留单因素计划和独立副本', () => {
  const original = create();
  const state = original.exportState();
  assert.equal(state.format, 'jianwei-comparison');
  assert.equal(state.formatVersion, 1);
  assert.equal(state.engineVersion, Engine.version);
  const restored = Suite.restoreComparison(clone(state));
  same(restored.report(), original.report());
  state.options.baseConfig.hidden[0] = 8;
  state.left.weights[0][0][0] += 99;
  same(restored.report(), original.report());
});

check('恢复已训练状态无需重训练，继续同步训练与未中断实验数值一致', () => {
  for (const [base, factor, left, right] of [
    [{ dataset: 'xor', hidden: [1] }, 'activation', 'tanh', 'relu'],
    [{ dataset: 'regression', hidden: [] }, 'learningRate', 0.02, 0.04],
    [{ dataset: 'outliers', hidden: [3, 2] }, 'loss', 'mse', 'mae'],
    [{ dataset: 'cfd', hidden: [2] }, 'activation', 'tanh', 'sigmoid']
  ]) {
    const original = create(base, factor, left, right);
    original.step(7);
    let restored;
    observeRestoration(calls => {
      restored = Suite.restoreComparison(clone(original.exportState()));
      same(calls, { step: 0, finalize: 0, test: 0 });
    });
    same(restored.exportState(), original.exportState());
    restored.step(3); original.step(3);
    same(restored.exportState(), original.exportState());
  }
});

check('冻结恢复只使用已保存终评缓存，两侧锁定且不能改选或再次终评', () => {
  for (const side of ['left', 'right']) {
    const original = create(); original.step(9); original.finalize(side);
    const state = clone(original.exportState());
    observeRestoration(calls => {
      const restored = Suite.restoreComparison(state);
      same(restored.report(), original.report());
      assert.equal(restored.left.locked, true);
      assert.equal(restored.right.locked, true);
      assert.equal(restored[side].finalized, true);
      assert.equal(restored[side === 'left' ? 'right' : 'left'].finalized, false);
      assert.throws(() => restored.step(), /锁定/);
      assert.throws(() => restored.finalize(side === 'left' ? 'right' : 'left'), /改选/);
      same(restored.finalize(side), original.report());
      same(calls, { step: 0, finalize: 0, test: 0 });
    });
  }
});

check('拒绝格式与版本错配，保留引擎数据划分版本检查', () => {
  for (const mutate of [
    state => { state.format = 'other'; }, state => { state.formatVersion = 2; },
    state => { state.engineVersion = 'future'; }, state => { state.left.engineVersion = 'future'; },
    state => { state.right.dataVersion = 'different-data'; }, state => { state.right.splitVersion = 'different-split'; }
  ]) {
    const state = create().exportState(); mutate(state);
    assert.throws(() => Suite.restoreComparison(state));
  }
});

check('拒绝不同步步数、超预算、非法参数、非有限权重和失控初始值', () => {
  for (const mutate of [
    state => { state.left.stepCount = 1; },
    state => { state.left.stepCount = state.right.stepCount = 10001; },
    state => { state.left.config.seed = 123; },
    state => { state.right.config.learningRate = 0.99; },
    state => { state.options.baseConfig.unknown = 1; },
    state => { state.left.weights[0][0][0] = Infinity; },
    state => { state.left.weights[0][0][0] += 0.01; state.right.weights[0][0][0] += 0.01; },
    state => { delete state.left.config.activation; },
    state => { state.left.biases = []; }
  ]) {
    const state = create().exportState(); mutate(state);
    assert.throws(() => Suite.restoreComparison(state));
  }
});

check('拒绝伪造探索/冻结转换、双侧终评及错配的选择、验证和测试缓存', () => {
  const original = create(); original.step(4); original.finalize('left');
  for (const mutate of [
    state => { state.status = 'exploring'; },
    state => { state.status = 'unknown'; },
    state => { state.selection = null; },
    state => { state.finalEvaluation = null; },
    state => { state.selection.side = 'right'; },
    state => { state.selection.step = 3; },
    state => { state.selection.validation.loss += 1; },
    state => { state.selection.scores.valBCE += 1; },
    state => { state.finalEvaluation.test.loss += 1; },
    state => { state.finalEvaluation.side = 'right'; },
    state => { state.left.finalized = false; state.left.testMetrics = null; },
    state => { state.right.finalized = true; state.right.testMetrics = clone(state.left.testMetrics); }
  ]) {
    const state = clone(original.exportState()); mutate(state);
    assert.throws(() => Suite.restoreComparison(state));
  }
  const exploring = create().exportState();
  exploring.selection = { side: 'left' };
  assert.throws(() => Suite.restoreComparison(exploring));
});

check('已训练权重造成数值溢出时不允许恢复为可运行对照', () => {
  const original = create({ dataset: 'regression', hidden: [2, 2] }); original.step(1);
  const state = original.exportState();
  state.left.weights.forEach(matrix => matrix.forEach(row => row.fill(1e308)));
  assert.throws(() => Suite.restoreComparison(state));
});

// Exercise the real Vue component methods without mounting the UI or requiring browser dependencies.
const components = {};
const storage = new Map();
let blockedStorage = false;
const window = {
  Vue: { component: (name, component) => { components[name] = component; } },
  NeuroEngine: Engine, ExperimentSuite: Suite,
  localStorage: {
    getItem(key) { if (blockedStorage) throw new Error('blocked'); return storage.get(key) || null; },
    setItem(key, value) { if (blockedStorage) throw new Error('blocked'); storage.set(key, String(value)); }
  }
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'learning-views.js'), 'utf8'), { window, clearTimeout, setTimeout });
function component(initial = null) {
  const definition = components['comparison-lab'];
  const instance = { initial };
  Object.assign(instance, definition.data.call(instance), definition.methods);
  for (const [key, getter] of Object.entries(definition.computed)) Object.defineProperty(instance, key, { get: () => getter.call(instance) });
  definition.created.call(instance);
  return instance;
}

check('组件恢复训练曲线、手动选择和共同指标，保持暂停且继续训练一致', () => {
  const first = component(); first.advance(5); first.choose('right'); first.report.chartMetric = 'valBCE';
  const snapshot = clone(first.exportCloudSnapshot());
  const second = component(); second.restoreCloudSnapshot(snapshot);
  same(second.exportCloudSnapshot(), snapshot);
  assert.equal(second.report.running, false);
  assert.equal(second._comparisonTimer, null);
  assert.equal(second.report.selectedSide, 'right');
  first.advance(2); second.advance(2);
  same(second._comparison.exportState(), first._comparison.exportState());
  same(second.history, first.history);
});

check('组件导出和导入都复制权重与曲线，不受外部后续修改影响', () => {
  const first = component(); first.advance(2);
  const snapshot = first.exportCloudSnapshot();
  const second = component(); second.restoreCloudSnapshot(snapshot);
  const expected = clone(second.exportCloudSnapshot());
  snapshot.controller.left.weights[0][0][0] += 100;
  snapshot.history[0].left.valAccuracy = -9;
  same(second.exportCloudSnapshot(), expected);
  const exported = second.exportCloudSnapshot(); exported.history[0].right.valBCE = -8;
  same(second.exportCloudSnapshot(), expected);
});

check('组件导入失败时原模型、曲线、控件及运行状态完全保留', () => {
  const active = component(); active.advance(3); active.report.running = true;
  const baseline = clone(active.exportCloudSnapshot());
  const originalController = active._comparison, originalHistory = active.history;
  for (const mutate of [
    state => { state.history = []; },
    state => { state.history[0].step = 1; },
    state => { state.history[state.history.length - 1].step = 99; },
    state => { state.history[state.history.length - 1].left.valBCE += 1; },
    state => { state.history[0].left.valAccuracy = NaN; },
    state => { state.metric = 'testAccuracy'; },
    state => { state.selectedSide = 'automatic-winner'; },
    state => { state.testExposureCount = -1; },
    state => { state.controller.right.stepCount += 1; },
    state => { state.formatVersion = 99; }
  ]) {
    const bad = clone(baseline); mutate(bad);
    assert.throws(() => active.restoreCloudSnapshot(bad));
    assert.equal(active._comparison, originalController);
    assert.equal(active.history, originalHistory);
    assert.equal(active.report.running, true);
    same(active.exportCloudSnapshot(), baseline);
  }
  active.pause();
});

check('恢复冻结组件保留选择、终评及测试暴露警告，不增加测试读取次数', () => {
  storage.clear();
  const first = component(); first.advance(2); first.choose('right'); first.finalize();
  const snapshot = clone(first.exportCloudSnapshot());
  assert.equal(snapshot.testExposureCount, 1);
  storage.clear(); // A different browser starts with no local exposure history.
  const restored = component();
  observeRestoration(calls => {
    restored.restoreCloudSnapshot(snapshot);
    assert.equal(restored.frozen, true);
    assert.equal(restored.report.selectedSide, 'right');
    assert.equal(restored.report.testExposureCount, 1);
    same(restored.report.finalEvaluation, first.report.finalEvaluation);
    restored.finalize();
    same(calls, { step: 0, finalize: 0, test: 0 });
  });
  restored.reset();
  assert.equal(restored.report.testExposureCount, 1, '新建同条件实验不能擦除已知测试信息');
  const mismatched = clone(snapshot); mismatched.selectedSide = 'left';
  assert.throws(() => restored.restoreCloudSnapshot(mismatched));
});

check('存储被禁用仍可恢复冻结存档，并显示无法持久化测试查看记录的提示', () => {
  const first = component(); first.choose('left'); first.finalize();
  const snapshot = clone(first.exportCloudSnapshot());
  blockedStorage = true;
  try {
    const restored = component(); restored.restoreCloudSnapshot(snapshot);
    assert.equal(restored.frozen, true);
    assert.ok(restored.report.testExposureCount >= 1);
    assert.match(restored.report.message, /未能保存/);
  } finally { blockedStorage = false; }
});

check('0 隐藏层线性基线与单节点结构可通过组件存档保留', () => {
  for (const hidden of [[], [1]]) {
    const first = component({ baseConfig: { dataset: 'regression', hidden }, factor: 'loss', leftValue: 'mse', rightValue: 'mae' });
    first.advance(2);
    const restored = component(); restored.restoreCloudSnapshot(clone(first.exportCloudSnapshot()));
    same(restored.report.plan.baseConfig.hidden, hidden);
    same(restored._comparison.exportState(), first._comparison.exportState());
  }
});

console.log(`\n${passed}/${passed} comparison state checks passed.`);
