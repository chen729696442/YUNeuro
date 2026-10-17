'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const NeuroEngine = require('./engine.js');
const Suite = require('./experiments.js');
let passed = 0;
function check(name, callback) {
  callback();
  passed += 1;
  console.log(`PASS ${name}`);
}
function compare(baseConfig = {}, factor = 'activation', leftValue = 'tanh', rightValue = 'relu') {
  return Suite.createComparison({ baseConfig, factor, leftValue, rightValue });
}
function parameters(model) { return { weights: model.weights, biases: model.biases }; }

check('案例目录内容完整，标注问题、观察重点及结论边界', () => {
  assert.equal(Suite.cases.length, 7);
  assert.equal(new Set(Suite.cases.map(item => item.id)).size, 7);
  for (const item of Suite.cases) {
    for (const key of ['id', 'title', 'category', 'summary', 'question', 'observe', 'boundary']) {
      assert.ok(typeof item[key] === 'string' && item[key].length > 0, `${item.id}.${key}`);
    }
    assert.ok(Array.isArray(item.steps) && item.steps.length >= 3);
    assert.ok(['lab', 'compare', 'backprop', 'cfd'].includes(item.view));
    assert.ok(item.config && item.config.seed === 42);
    const model = NeuroEngine.create(item.config);
    assert.ok(Number.isFinite(model.metrics('train').loss));
    assert.ok(Number.isFinite(model.metrics('validation').loss));
    if (item.comparison) {
      const experiment = Suite.createComparison({ baseConfig: item.config, ...item.comparison });
      assert.equal(experiment.report().step, 0);
    }
  }
  assert.ok(Object.isFrozen(Suite.cases));
});

check('浏览器全局导出，不依赖 DOM', () => {
  const window = { NeuroEngine };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'experiments.js'), 'utf8'), { window });
  assert.equal(typeof window.ExperimentSuite.createComparison, 'function');
  assert.equal(window.ExperimentSuite.cases.length, 7);
});

check('三个因素均保持同初始化、数据和划分，输入配置不被修改', () => {
  for (const dataset of ['circle', 'xor', 'spiral', 'regression', 'outliers', 'cfd']) {
    const factors = [['activation', 'tanh', 'relu'], ['learningRate', 0.02, 0.2]];
    if (['regression', 'outliers', 'cfd'].includes(dataset)) factors.push(['loss', 'mse', 'mae']);
    for (const [factor, leftValue, rightValue] of factors) {
      const config = { dataset, hidden: [3, 2], seed: 17 };
      const original = structuredClone(config);
      const experiment = compare(config, factor, leftValue, rightValue);
      assert.deepEqual(config, original);
      assert.deepEqual(parameters(experiment.left), parameters(experiment.right));
      assert.deepEqual(experiment.left.splits, experiment.right.splits);
      assert.deepEqual(experiment.left.splitInfo, experiment.right.splitInfo);
      const left = structuredClone(experiment.plan.leftConfig);
      const right = structuredClone(experiment.plan.rightConfig);
      delete left[factor];
      delete right[factor];
      assert.deepEqual(left, right);
      assert.notEqual(experiment.plan.leftConfig[factor], experiment.plan.rightConfig[factor]);
      assert.equal(experiment.plan.maxSteps, 10000);
    }
  }
});

check('拒绝无效因素、相同对照值、任务错配和额外配置', () => {
  assert.throws(() => Suite.createComparison(), /配置/);
  assert.throws(() => compare({}, 'hidden', [2], [3]), /只支持/);
  assert.throws(() => compare({}, 'activation', 'tanh', 'tanh'), /必须不同/);
  assert.throws(() => Suite.createComparison({ factor: 'activation', rightValue: 'tanh' }), /明确提供/);
  assert.throws(() => compare({}, 'activation', 'tanh', 'softmax'), /激活函数/);
  assert.throws(() => compare({}, 'learningRate', 0, 0.1), /学习率/);
  assert.throws(() => compare({}, 'learningRate', NaN, 0.1), /学习率/);
  assert.throws(() => compare({}, 'learningRate', '0.1', 0.2), /学习率/);
  assert.throws(() => compare({}, 'loss', 'mse', 'mae'), /仅适用/);
  assert.throws(() => compare({ dataset: 'regression' }, 'loss', 'bce', 'mae'), /不匹配/);
  assert.throws(() => compare({ dataset: 'regression', loss: 'bce' }), /不匹配/);
  assert.throws(() => compare({ unknownFactor: 10 }), /固定条件/);
  assert.throws(() => Suite.createComparison({ factor: 'activation', leftValue: 'tanh', rightValue: 'relu', rightConfig: { hidden: [8] } }), /对照选项/);
  assert.throws(() => compare({ seed: -1 }), /随机种子/);
});

check('同步训练并按任务提供共同验证指标，不排名原始损失', () => {
  for (const dataset of ['xor', 'outliers']) {
    const classification = dataset === 'xor';
    const experiment = classification ? compare({ dataset }) : compare({ dataset }, 'loss', 'mse', 'mae');
    const initial = experiment.report();
    const after = experiment.step(8);
    assert.equal(after.step, 8);
    assert.equal(experiment.left.stepCount, 8);
    assert.equal(experiment.right.stepCount, 8);
    assert.notEqual(after.left.metrics.train.loss, initial.left.metrics.train.loss);
    assert.equal(after.left.metrics.validation.step, 8);
    assert.deepEqual(after.commonMetrics.map(metric => metric.key), classification ? ['valAccuracy', 'valBCE'] : ['valMAE', 'valRMSE']);
    for (const side of ['left', 'right']) {
      const record = after[side];
      assert.deepEqual(record.scores, classification
        ? { valAccuracy: record.metrics.validation.accuracy, valBCE: record.metrics.validation.loss }
        : { valMAE: record.metrics.validation.mae, valRMSE: record.metrics.validation.rmse });
      assert.equal(Object.hasOwn(record.metrics, 'test'), false);
    }
    assert.equal(Object.hasOwn(after, 'winner'), false);
    assert.equal(after.plan.rawLossComparable, classification);
  }
});

check('未明确选择前不评估测试集，报告本身不偷偷终评', () => {
  const experiment = compare();
  for (let i = 0; i < 3; i += 1) {
    const report = experiment.report();
    assert.equal(report.status, 'exploring');
    assert.equal(report.selection, null);
    assert.equal(report.finalEvaluation, null);
    assert.equal(experiment.left.finalized, false);
    assert.equal(experiment.right.finalized, false);
  }
  assert.equal(Object.hasOwn(experiment.left.splits, 'test'), false);
  assert.throws(() => experiment.left.metrics('test'), /finalize/);
  assert.throws(() => experiment.finalize(), /明确选择/);
  assert.throws(() => experiment.finalize('best'), /明确选择/);
  assert.throws(() => experiment.left.finalize(), /明确选择/);
});

check('只有人工选定侧被测试，记录选择前验证结果并冻结双侧', () => {
  const originalCreate = NeuroEngine.create;
  const calls = [];
  let created = 0;
  NeuroEngine.create = function (config) {
    const engine = originalCreate(config);
    const side = created++ === 0 ? 'left' : 'right';
    const originalFinalize = engine.finalize;
    engine.finalize = () => { calls.push(side); return originalFinalize(); };
    return engine;
  };
  let experiment;
  try { experiment = compare(); } finally { NeuroEngine.create = originalCreate; }
  experiment.step(12);
  const before = experiment.report();
  assert.deepEqual(calls, []);
  // Intentionally select a side explicitly; there is no automatic winner or test-based choice.
  const final = experiment.finalize('right');
  assert.deepEqual(calls, ['right']);
  assert.equal(final.status, 'finalized');
  assert.equal(final.selection.side, 'right');
  assert.equal(final.selection.step, 12);
  assert.deepEqual(final.selection.validation, before.right.metrics.validation);
  assert.deepEqual(final.selection.scores, before.right.scores);
  assert.equal(final.finalEvaluation.side, 'right');
  assert.equal(final.finalEvaluation.test.step, 12);
  assert.equal(experiment.right.finalized, true);
  assert.equal(experiment.left.finalized, false);
  assert.equal(experiment.left.locked, true);
  assert.equal(experiment.right.locked, true);
  assert.throws(() => experiment.step(), /锁定/);
  assert.throws(() => experiment.left.step(), /同步/);
  assert.throws(() => experiment.right.step(), /同步/);
  assert.throws(() => experiment.finalize('left'), /不能改选/);
  assert.deepEqual(experiment.finalize('right'), final);
  assert.deepEqual(calls, ['right'], '重复终评不能重复查看测试集');
  assert.equal(Object.hasOwn(final.left.metrics, 'test'), false);
  assert.equal(Object.hasOwn(final.right.metrics, 'test'), false);
});

check('调用者不能通过导出配置、参数或报告改变配对模型', () => {
  const base = { hidden: [2], seed: 42 };
  const experiment = compare(base);
  const original = parameters(experiment.left);
  base.hidden[0] = 8;
  assert.deepEqual(experiment.left.layers, [2, 2, 1]);
  assert.throws(() => { experiment.left.learningRate = 0.9; }, TypeError);
  assert.throws(() => { experiment.left.weights[0][0][0] += 10; }, TypeError);
  assert.throws(() => { experiment.plan.leftConfig.hidden.push(8); }, TypeError);
  assert.throws(() => experiment.left.loadState({}), /不可修改/);
  const report = experiment.report();
  report.left.config.hidden[0] = 8;
  report.left.metrics.validation.loss = -100;
  assert.deepEqual(parameters(experiment.left), original);
  assert.deepEqual(experiment.report().left.config.hidden, [2]);
  assert.ok(experiment.report().left.metrics.validation.loss >= 0);
  const options = { factor: 'activation', leftValue: 'tanh', rightValue: 'relu' };
  const independent = Suite.createComparison(options);
  options.leftValue = 'sigmoid';
  assert.equal(independent.report().left.value, 'tanh');
});

check('不合法步数不产生部分更新，10,000 步预算同步生效', () => {
  const experiment = compare({ dataset: 'regression', hidden: [], learningRate: 0.03 }, 'learningRate', 0.02, 0.04);
  const original = parameters(experiment.left);
  for (const count of [0, -1, 0.5, NaN, Infinity, '1', 10001]) assert.throws(() => experiment.step(count), /步数/);
  assert.equal(experiment.report().step, 0);
  assert.deepEqual(parameters(experiment.left), original);
  experiment.step(9999);
  assert.equal(experiment.report().step, 9999);
  assert.throws(() => experiment.step(2), /预算/);
  assert.equal(experiment.report().step, 9999);
  experiment.step();
  assert.equal(experiment.report().step, 10000);
  assert.throws(() => experiment.step(), /预算/);
  assert.equal(experiment.left.stepCount, experiment.right.stepCount);
});

check('一侧数值异常时双侧一起回退，不残留部分训练', () => {
  const experiment = compare({ dataset: 'regression', hidden: [] }, 'learningRate', 0.02, 1e308);
  const leftBefore = parameters(experiment.left);
  const rightBefore = parameters(experiment.right);
  assert.throws(() => experiment.step(), /数值异常/);
  assert.equal(experiment.report().step, 0);
  assert.equal(experiment.right.stepCount, 0);
  assert.deepEqual(parameters(experiment.left), leftBefore);
  assert.deepEqual(parameters(experiment.right), rightBefore);
});

console.log(`\n${passed}/${passed} experiment checks passed.`);
