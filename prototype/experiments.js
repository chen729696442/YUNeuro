/* 公开学习案例与单因素对照；探索和选择模型时仅使用训练集及验证集。 */
(function (root, factory) {
  'use strict';
  var engine = typeof module === 'object' && module.exports ? require('./engine.js') : root.NeuroEngine;
  var api = factory(engine);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ExperimentSuite = api;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this, function (NeuroEngine) {
  'use strict';

  var MAX_STEPS = 10000;
  var BOUNDARY = '这是单次固定种子的受控演示，只说明当前数据、划分、初始化和训练步预算下的行为，不能推出某个配置普遍更好。验证集用于探索与选择；测试集只在锁定所选模型后评价一次。';

  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function freeze(value) {
    if (value && typeof value === 'object') {
      Object.keys(value).forEach(function (key) { freeze(value[key]); });
      Object.freeze(value);
    }
    return value;
  }
  function equal(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

  var cases = freeze([
    {
      id: 'xor-nonlinearity', title: '异或为什么需要非线性', category: '入门探索',
      summary: '从四个象限的标签出发，观察小网络怎样形成非线性分类边界。',
      question: '为什么一条直线不能同时分开两个异号象限和两个同号象限？',
      steps: ['先检查异或数据：两个输入异号时标签为 1。', '从第 0 步开始训练，暂停并点击数据点检查预测。', '观察隐藏层激活和二维决策边界随训练的变化。'],
      observe: '重点看预测概率、决策边界和验证集准确率，而不是只看节点颜色。',
      boundary: '示例只涉及二维合成分类；训练成功不证明网络能够解决任意非线性问题。',
      config: { dataset: 'xor', hidden: [4, 3], activation: 'tanh', learningRate: 0.08, loss: 'bce', seed: 42 }, view: 'lab'
    },
    {
      id: 'activation-control', title: '只改变激活函数', category: '受控比较',
      summary: '使用相同数据、初始化参数与训练步数，对照 Tanh 和 ReLU。',
      question: '在这一次固定实验中，激活函数如何改变梯度和验证表现？',
      steps: ['确认左右两侧只有激活函数不同。', '同步执行相同数量的训练步，查看共同的验证指标。', '依据验证表现选择一侧，再锁定并执行一次最终测试。'],
      observe: '比较验证 BCE 和准确率；如果两个指标给出不同倾向，需要说明取舍。',
      boundary: BOUNDARY,
      config: { dataset: 'circle', hidden: [4, 3], activation: 'tanh', learningRate: 0.08, loss: 'bce', seed: 42 },
      comparison: { factor: 'activation', leftValue: 'tanh', rightValue: 'relu' }, view: 'compare'
    },
    {
      id: 'learning-rate', title: '学习率怎样改变训练轨迹', category: '受控比较',
      summary: '固定网络和激活函数，仅比较两个学习率。',
      question: '更新步幅更大，是否一定在相同步数内得到更好的验证结果？',
      steps: ['检查两侧固定条件与共享随机种子。', '同步运行，观察两侧训练损失和共同验证指标曲线。', '在相同步数处暂停，比较收敛速度与当前验证表现。'],
      observe: '关注收敛速度与验证指标，不预设较大的学习率一定振荡或发散。',
      boundary: BOUNDARY,
      config: { dataset: 'circle', hidden: [4, 3], activation: 'tanh', learningRate: 0.08, loss: 'bce', seed: 42 },
      comparison: { factor: 'learningRate', leftValue: 0.02, rightValue: 0.2 }, view: 'compare'
    },
    {
      id: 'outlier-loss', title: '离群点下的 MSE 与 MAE', category: '回归实验',
      summary: '在相同含目标扰动的数据上训练两个线性输出网络。',
      question: '平方惩罚与绝对误差惩罚，会怎样影响同一数据上的拟合？',
      steps: ['确认任务为回归，输出层不使用 Sigmoid。', '仅改变损失函数并同步训练。', '用同一验证集上的 MAE 和 RMSE 比较，切换共同验证曲线检查差异。'],
      observe: '两种原始训练损失的数值不直接排名；验证 MAE 与 RMSE 对大误差的敏感程度不同。',
      boundary: BOUNDARY + ' 目标扰动在划分前加入，因此验证集与测试集也可能含离群点；这些误差不等于对无噪声真实函数的误差，不能据此宣布 MAE 总是更稳健或更准确。',
      config: { dataset: 'outliers', hidden: [4, 3], activation: 'tanh', learningRate: 0.05, loss: 'mse', seed: 42 },
      comparison: { factor: 'loss', leftValue: 'mse', rightValue: 'mae' }, view: 'compare'
    },
    {
      id: 'capacity-validation', title: '训练集下降以后，再看验证集', category: '泛化观察',
      summary: '分别尝试不同网络容量，检查训练拟合和留出验证表现是否同步。',
      question: '训练误差降低，为什么不足以说明未见数据上的表现改善？',
      steps: ['运行当前网络，同时记录训练和验证指标。', '修改隐藏层容量后，从相同种子重新开始并记录新的实验。', '选择配置时使用验证集；最终测试前明确锁定配置。'],
      observe: '观察训练与验证之间的差距；此案例是分次探索，不伪装成只改变激活函数的配对实验。',
      boundary: '小型合成数据不保证出现明显过拟合。反复参考同一验证集也会造成选择偏倚；测试集不能反复用来调参。',
      config: { dataset: 'spiral', hidden: [8, 8, 8], activation: 'tanh', learningRate: 0.08, loss: 'bce', seed: 42 }, view: 'lab'
    },
    {
      id: 'weight-backprop', title: '追踪一个权重为什么这样更新', category: '计算追踪',
      summary: '把单样本的局部导数、批次平均梯度与 SGD 更新对应起来。',
      question: '当前权重会增加还是减少，依据是单样本梯度还是训练批次平均梯度？',
      steps: ['选择一个神经元和样本，检查加权输入与激活值。', '切换损失与反向求导步骤，确认权重保持不变。', '查看批次更新预览，先预测方向，再执行一次更新核对。'],
      observe: '反向传播负责计算梯度；只有执行 SGD 更新才改变参数。单样本梯度和批次平均梯度可能方向不同。',
      boundary: '本案例采用全批次 SGD，不能把更新公式直接当作 Adam 等优化器的完整更新规则。',
      config: { dataset: 'xor', hidden: [3], activation: 'tanh', learningRate: 0.08, loss: 'bce', seed: 42 }, view: 'backprop'
    },
    {
      id: 'cfd-surrogate', title: 'CFD 代理模型的完整流程', category: '应用流程',
      summary: '使用简化平行板层流的中心差分数据，串联代理模型训练、验证、选择和最终测试。',
      question: '代理模型的数值误差，能否直接等同于真实工程条件下的物理可靠性？',
      steps: ['先阅读数据来源、输入输出定义及训练／验证／测试划分。', '只使用训练集更新权重，使用验证集观察与选择。', '锁定模型后执行一次测试，并阅读适用范围和限制。'],
      observe: '查看共同的回归误差指标与数据范围；来源、单位、生成方式及物理含义以 CFD 数据说明为准。',
      boundary: '数据来自简化平行板充分发展层流的数值解，不是通用 CFD 软件或实验测量；本案例不含实验验证或工程认证，不能据此断言真实复杂流场的可靠性。分布外外推需要另行验证。',
      config: { dataset: 'cfd', hidden: [6, 4], activation: 'tanh', learningRate: 0.05, loss: 'mse', seed: 42 }, view: 'cfd'
    }
  ]);

  function normalizeConfig(base) {
    if (base === undefined) base = {};
    if (!base || typeof base !== 'object' || Array.isArray(base)) throw new Error('baseConfig 必须是配置对象。');
    var known = ['hidden', 'activation', 'learningRate', 'dataset', 'seed', 'loss'];
    Object.keys(base).forEach(function (key) { if (known.indexOf(key) < 0) throw new Error('不支持的固定条件：' + key); });
    var config = {
      hidden: base.hidden === undefined ? [4, 3] : copy(base.hidden),
      activation: base.activation === undefined ? 'tanh' : base.activation,
      learningRate: base.learningRate === undefined ? 0.08 : base.learningRate,
      dataset: base.dataset === undefined ? 'circle' : base.dataset,
      seed: base.seed === undefined ? 42 : base.seed
    };
    var classification = ['circle', 'xor', 'spiral'].indexOf(config.dataset) >= 0;
    config.loss = base.loss === undefined ? (classification ? 'bce' : 'mse') : base.loss;
    if (!Array.isArray(config.hidden) || config.hidden.length > 3 || !config.hidden.every(function (n) { return Number.isInteger(n) && n >= 1 && n <= 8; })) throw new Error('隐藏层必须为 0–3 层，每层 1–8 个节点。');
    if (['circle', 'xor', 'spiral', 'regression', 'outliers', 'cfd'].indexOf(config.dataset) < 0) throw new Error('数据集不受支持。');
    if (['tanh', 'relu', 'sigmoid'].indexOf(config.activation) < 0) throw new Error('激活函数不受支持。');
    if (!Number.isFinite(config.learningRate) || config.learningRate <= 0) throw new Error('学习率必须为正的有限数值。');
    if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 4294967295) throw new Error('随机种子必须为 32 位无符号整数。');
    if (classification ? config.loss !== 'bce' : ['mse', 'mae'].indexOf(config.loss) < 0) throw new Error('损失函数与任务不匹配。');
    return config;
  }

  function buildComparison(options, savedState) {
    if (!NeuroEngine || typeof NeuroEngine.create !== 'function') throw new Error('请先加载 NeuroEngine。');
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('请提供对照实验配置。');
    Object.keys(options).forEach(function (key) {
      if (['baseConfig', 'factor', 'leftValue', 'rightValue'].indexOf(key) < 0) throw new Error('不支持的对照选项：' + key);
    });
    var factor = options.factor;
    if (['activation', 'learningRate', 'loss'].indexOf(factor) < 0) throw new Error('对照只支持改变激活函数、学习率或回归损失中的一项。');
    var leftValue = options.leftValue, rightValue = options.rightValue;
    if (leftValue === undefined || rightValue === undefined) throw new Error('请明确提供左右对照值。');
    if (leftValue === rightValue) throw new Error('左右对照值必须不同。');
    var base = normalizeConfig(options.baseConfig);
    if (factor === 'loss' && ['circle', 'xor', 'spiral'].indexOf(base.dataset) >= 0) throw new Error('损失比较仅适用于回归任务的 MSE 与 MAE。');
    var leftConfig = copy(base), rightConfig = copy(base);
    leftConfig[factor] = leftValue;
    rightConfig[factor] = rightValue;
    leftConfig = normalizeConfig(leftConfig);
    rightConfig = normalizeConfig(rightConfig);
    var left = NeuroEngine.create(leftConfig), right = NeuroEngine.create(rightConfig);
    // 显式核对参数与数据划分相同，保证两侧除了指定因素之外起点一致。
    if (!equal(left.weights, right.weights) || !equal(left.biases, right.biases) || !equal(left.splits, right.splits)) throw new Error('内核没有保持初始化或数据划分一致，拒绝创建失控对照。');
    var task = left.task;
    // MSE 与 MAE 的定义及数值尺度不同，统一在同一验证集上用 MAE、RMSE 比较。
    var commonMetrics = freeze(task === 'classification' ? [
      { key: 'valAccuracy', label: '验证准确率', direction: 'higher' },
      { key: 'valBCE', label: '验证 BCE', direction: 'lower' }
    ] : [
      { key: 'valMAE', label: '验证 MAE', direction: 'lower' },
      { key: 'valRMSE', label: '验证 RMSE', direction: 'lower' }
    ]);
    var factorLabel = { activation: '隐藏层激活函数', learningRate: '学习率', loss: '回归损失函数' }[factor];
    var plan = freeze({
      factor: factor, factorLabel: factorLabel, task: task, seed: base.seed, maxSteps: MAX_STEPS,
      baseConfig: copy(base), leftConfig: copy(leftConfig), rightConfig: copy(rightConfig),
      fixedConditions: ['同一数据集与样本划分', '同一网络结构与初始权重和偏置', '同一随机种子', '相同训练步预算', '仅使用训练集梯度更新'],
      splitInfo: copy(left.splitInfo), commonMetrics: copy(commonMetrics),
      selectionPolicy: '手动依据验证集选择一侧；不自动评定赢家，不使用测试集挑选配置。',
      rawLossComparable: factor !== 'loss', boundary: BOUNDARY
    });
    var selection = null, finalEvaluation = null, status = 'exploring';

    function scores(validation) {
      return task === 'classification' ? { valAccuracy: validation.accuracy, valBCE: validation.loss } : { valMAE: validation.mae, valRMSE: validation.rmse };
    }
    function sideReport(model, config, value) {
      var train = model.metrics('train'), validation = model.metrics('validation');
      return { value: value, label: String(value), config: copy(config), metrics: { train: train, validation: validation }, scores: scores(validation) };
    }
    function report() {
      if (left.stepCount !== right.stepCount) throw new Error('对照步数不一致。');
      return {
        status: status, step: left.stepCount, maxSteps: MAX_STEPS, factor: factor, plan: plan,
        commonMetrics: copy(commonMetrics),
        left: sideReport(left, leftConfig, leftValue), right: sideReport(right, rightConfig, rightValue),
        selection: selection ? copy(selection) : null, finalEvaluation: finalEvaluation ? copy(finalEvaluation) : null,
        boundary: BOUNDARY
      };
    }
    function step(count) {
      if (status === 'finalized') throw new Error('对照已锁定，不能继续训练；请新建实验。');
      count = count === undefined ? 1 : count;
      if (!Number.isInteger(count) || count <= 0 || left.stepCount + count > MAX_STEPS) throw new Error('训练步数必须为正整数，且总预算不能超过 10,000 步。');
      var leftBefore = left.exportState(), rightBefore = right.exportState();
      try {
        for (var i = 0; i < count; i += 1) {
          left.step();
          right.step();
        }
        var result = report();
        [result.left, result.right].forEach(function (side) {
          ['train', 'validation'].forEach(function (split) {
            if (!Number.isFinite(side.metrics[split].loss) || !Number.isFinite(side.metrics[split].mae) || !Number.isFinite(side.metrics[split].rmse)) throw new Error('出现数值异常；已回退本次更新，请新建实验并降低学习率。');
          });
        });
        return result;
      } catch (error) {
        // 任一侧更新失败都回滚两侧，避免出现训练步数或比较预算不一致。
        left.loadState(leftBefore);
        right.loadState(rightBefore);
        throw error;
      }
    }
    function finalize(side) {
      if (side !== 'left' && side !== 'right') throw new Error('请先明确选择 left 或 right，再执行最终测试。');
      if (status === 'finalized') {
        if (selection.side !== side) throw new Error('已完成最终测试，不能改选另一侧。');
        return report();
      }
      var selected = side === 'left' ? left : right;
      var validation = selected.metrics('validation');
      var choice = { side: side, step: selected.stepCount, validation: copy(validation), scores: scores(validation) };
      // 在首次接触测试指标前，先固定所选侧及当时的验证记录，禁止根据测试结果改选。
      selection = freeze(choice);
      try {
        var test = selected.finalize();
        finalEvaluation = freeze({ side: side, step: selected.stepCount, test: copy(test) });
        status = 'finalized';
      } catch (error) {
        selection = null;
        throw error;
      }
      return report();
    }
    function readonlyModel(model) {
      var facade = {};
      ['layers', 'weights', 'biases', 'data', 'splitInfo'].forEach(function (key) {
        Object.defineProperty(facade, key, { enumerable: true, get: function () { return freeze(copy(model[key])); } });
      });
      ['task', 'activation', 'learningRate', 'dataset', 'seed', 'loss', 'lossFunction', 'outputActivation', 'stepCount', 'engineVersion', 'dataVersion', 'splitVersion', 'finalized'].forEach(function (key) {
        Object.defineProperty(facade, key, { enumerable: true, get: function () { return model[key]; } });
      });
      Object.defineProperty(facade, 'locked', { enumerable: true, get: function () { return status === 'finalized'; } });
      // 对照界面的只读访问接口不提供留出测试样本；浏览器本地计算仍属于评估流程约定。
      Object.defineProperty(facade, 'splits', { enumerable: true, get: function () { return freeze(copy({ train: model.splits.train, validation: model.splits.validation })); } });
      facade.metrics = function (split) { return copy(model.metrics(split)); };
      facade.trace = function (index) { return copy(model.trace(index)); };
      facade.predict = function (input) { return model.predict(input); };
      facade.step = function () { throw new Error('请通过 comparison.step() 同步推进两侧。'); };
      facade.finalize = function () { throw new Error('请通过 comparison.finalize(side) 明确选择后测试。'); };
      facade.loadState = function () { throw new Error('对照配置不可修改，请新建实验。'); };
      return Object.freeze(facade);
    }
    function exportState() {
      return {
        format: 'jianwei-comparison', formatVersion: 1, engineVersion: NeuroEngine.version,
        options: { baseConfig: copy(base), factor: factor, leftValue: leftValue, rightValue: rightValue },
        left: left.exportState(), right: right.exportState(),
        selection: selection ? copy(selection) : null,
        finalEvaluation: finalEvaluation ? copy(finalEvaluation) : null, status: status
      };
    }
    if (savedState) {
      var invalid = function () { throw new Error('对照存档不兼容或不完整，无法恢复。'); };
      if (!savedState.left || !savedState.right || !Number.isInteger(savedState.left.stepCount) || savedState.left.stepCount < 0 || savedState.left.stepCount > MAX_STEPS || savedState.left.stepCount !== savedState.right.stepCount) invalid();
      // 只重建固定数据和初始化，然后载入已存参数；不重放训练，也不重新评价测试集。
      [['left', left, leftConfig], ['right', right, rightConfig]].forEach(function (entry) {
        var state = savedState[entry[0]], model = entry[1], expected = entry[2];
        var keys = ['hidden', 'activation', 'learningRate', 'dataset', 'seed', 'loss'];
        if (!state.config || keys.some(function (key) { return !Object.prototype.hasOwnProperty.call(state.config, key); }) || !equal(normalizeConfig(state.config), expected)) invalid();
        if (state.stepCount === 0 && (!equal(state.weights, model.weights) || !equal(state.biases, model.biases))) invalid();
        model.loadState(state);
      });
      if (savedState.status === 'exploring') {
        if (savedState.selection !== null || savedState.finalEvaluation !== null || left.finalized || right.finalized) invalid();
      } else if (savedState.status === 'finalized') {
        var choice = savedState.selection, evaluation = savedState.finalEvaluation;
        if (!choice || (choice.side !== 'left' && choice.side !== 'right') || choice.step !== left.stepCount || !evaluation || evaluation.side !== choice.side || evaluation.step !== left.stepCount) invalid();
        var selected = choice.side === 'left' ? left : right, other = choice.side === 'left' ? right : left;
        if (!selected.finalized || other.finalized) invalid();
        var validation = selected.metrics('validation');
        // 验证指标可重算核对；测试记录仅检查缓存一致性，不能据此声称服务器已核验结果。
        if (!sameMetric(choice.validation, validation) || !sameScores(choice.scores, scores(validation))) invalid();
        if (!sameMetric(evaluation.test, savedState[choice.side].testMetrics)) invalid();
        selection = freeze(copy(choice));
        finalEvaluation = freeze(copy(evaluation));
        status = 'finalized';
      } else invalid();
      var restored = report();
      [restored.left, restored.right].forEach(function (side) {
        if (!validMetric(side.metrics.train, restored.step, task) || !validMetric(side.metrics.validation, restored.step, task)) invalid();
      });
    }
    return Object.freeze({ left: readonlyModel(left), right: readonlyModel(right), plan: plan, step: step, report: report, finalize: finalize, exportState: exportState });
  }

  function validMetric(metric, step, task) {
    return !!metric && typeof metric === 'object' && metric.step === step &&
      ['loss', 'mae', 'rmse'].every(function (key) { return Number.isFinite(metric[key]) && metric[key] >= 0; }) &&
      (task === 'classification' ? Number.isFinite(metric.accuracy) && metric.accuracy >= 0 && metric.accuracy <= 1 : metric.accuracy === null);
  }
  function sameMetric(actual, expected) {
    return !!actual && !!expected && ['step', 'loss', 'accuracy', 'mae', 'rmse'].every(function (key) { return actual[key] === expected[key]; }) && Object.keys(actual).length === 5;
  }
  function sameScores(actual, expected) {
    return !!actual && Object.keys(actual).length === Object.keys(expected).length && Object.keys(expected).every(function (key) { return actual[key] === expected[key]; });
  }
  function createComparison(options) { return buildComparison(options, null); }
  function restoreComparison(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state) || state.format !== 'jianwei-comparison' || state.formatVersion !== 1 || state.engineVersion !== NeuroEngine.version || !state.options) throw new Error('对照存档格式或版本不兼容。');
    return buildComparison(state.options, state);
  }

  return Object.freeze({ cases: cases, createComparison: createComparison, restoreComparison: restoreComparison, maxSteps: MAX_STEPS, boundary: BOUNDARY });
});
