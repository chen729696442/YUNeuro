/* 可逐步检查的小型多层感知机；界面展示的数值均来自本内核的实际计算。 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NeuroEngine = api;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '0.2.0';
  var DATA_VERSION = 'synthetic-v2';
  var SPLIT_VERSION = 'fixed-60-20-20-v1';

  function seededRandom(seed) {
    var state = seed >>> 0;
    return function () {
      state = (state + 0x6D2B79F5) | 0;
      var value = Math.imul(state ^ (state >>> 15), 1 | state);
      value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function sigmoid(value) {
    // 按输入正负改写等价公式，避免对很大的正数直接求指数而溢出。
    if (value >= 0) return 1 / (1 + Math.exp(-value));
    var exponential = Math.exp(value);
    return exponential / (1 + exponential);
  }

  // 二元交叉熵直接用输出层的未激活值计算，避免 log(0)，也无需裁剪概率。
  function binaryLoss(logit, label) {
    return Math.max(logit, 0) - label * logit + Math.log1p(Math.exp(-Math.abs(logit)));
  }

  function activate(value, name) {
    if (name === 'relu') return Math.max(0, value);
    if (name === 'sigmoid') return sigmoid(value);
    return Math.tanh(value);
  }

  function derivative(value, output, name) {
    if (name === 'relu') return value > 0 ? 1 : 0; // 在不可导的零点处约定使用次梯度 0。
    if (name === 'sigmoid') return output * (1 - output);
    return 1 - output * output;
  }

  function makeData(name, random) {
    var samples = [];
    var count = 160;
    for (var index = 0; index < count; index += 1) {
      var x;
      var y;
      var isOutlier = false;
      if (name === 'regression' || name === 'outliers') {
        var coordinate = -1 + index * 2 / (count - 1);
        x = [coordinate, 0];
        y = 0.65 * Math.sin(Math.PI * coordinate) + 0.35 * coordinate + (random() - 0.5) * 0.12;
        // 在划分集合前，固定给 8 个样本（占 5%）添加目标值扰动。
        isOutlier = name === 'outliers' && index % 20 === 7;
        if (isOutlier) y += (Math.floor(index / 20) % 2 === 0 ? 1 : -1) * 1.6;
      } else if (name === 'xor') {
        var quadrant = index % 4;
        var first = (0.15 + random() * 0.8) * (quadrant < 2 ? -1 : 1);
        var second = (0.15 + random() * 0.8) * (quadrant % 2 === 0 ? -1 : 1);
        x = [first, second];
        // 输入的符号代表布尔值；两输入异号时，异或标签恰好为 1。
        y = first * second < 0 ? 1 : 0;
      } else if (name === 'spiral') {
        var arm = index % 2;
        var progress = (Math.floor(index / 2) + 1) / (count / 2);
        var radius = 0.06 + progress * 0.89;
        var angle = progress * Math.PI * 1.35 + arm * Math.PI + (random() - 0.5) * 0.3;
        x = [radius * Math.cos(angle), radius * Math.sin(angle)];
        y = arm;
      } else {
        var inner = index % 2 === 0;
        var distance = inner ? Math.sqrt(random()) * 0.46 : 0.69 + random() * 0.29;
        var direction = random() * Math.PI * 2;
        x = [distance * Math.cos(direction), distance * Math.sin(direction)];
        y = inner ? 1 : 0;
      }
      samples.push({ id: name + '-' + String(index).padStart(3, '0'), x: x, y: y, isOutlier: isOutlier });
    }
    return samples;
  }

  function shuffle(values, random) {
    var result = values.slice();
    for (var i = result.length - 1; i > 0; i -= 1) {
      var j = Math.floor(random() * (i + 1));
      var temporary = result[i];
      result[i] = result[j];
      result[j] = temporary;
    }
    return result;
  }

  function splitData(samples, classification, random) {
    // 分类按标签分层后各自划分，避免小样本中某集合的类别比例偶然失衡。
    var splits = { train: [], validation: [], test: [] };
    var groups = classification ? [samples.filter(function (s) { return s.y === 0; }), samples.filter(function (s) { return s.y === 1; })] : [samples];
    groups.forEach(function (group) {
      var ordered = shuffle(group, random);
      var trainEnd = Math.round(group.length * 0.6);
      var validationEnd = trainEnd + Math.round(group.length * 0.2);
      splits.train = splits.train.concat(ordered.slice(0, trainEnd));
      splits.validation = splits.validation.concat(ordered.slice(trainEnd, validationEnd));
      splits.test = splits.test.concat(ordered.slice(validationEnd));
    });
    Object.keys(splits).forEach(function (name) { splits[name] = shuffle(splits[name], random); });
    return splits;
  }

  function cfdDataset(seed) {
    var provider = typeof window !== 'undefined' && window.CFDFlow;
    if (!provider && typeof require === 'function') provider = require('./cfd.js');
    if (!provider || typeof provider.generateDataset !== 'function') throw new Error('CFDFlow must be loaded before creating the CFD experiment.');
    return provider.generateDataset({ seed: seed });
  }

  function copy(value) { return JSON.parse(JSON.stringify(value)); }

  function create(options) {
    options = options || {};
    if (options.hidden !== undefined && !Array.isArray(options.hidden)) throw new Error('Hidden layers must be an array.');
    var hidden = options.hidden === undefined ? [4, 3] : options.hidden.slice();
    var activation = options.activation || 'tanh';
    var dataset = options.dataset || 'circle';
    var learningRate = options.learningRate === undefined ? 0.08 : Number(options.learningRate);
    var seed = options.seed === undefined ? 42 : Number(options.seed);
    var classification = ['circle', 'xor', 'spiral'].indexOf(dataset) >= 0;
    var lossName = options.loss || (classification ? 'bce' : 'mse');
    if (!hidden.every(function (size) { return Number.isInteger(size) && size > 0; })) {
      throw new Error('Hidden layers must contain positive integer sizes.');
    }
    if (['tanh', 'relu', 'sigmoid'].indexOf(activation) < 0) throw new Error('Unsupported activation.');
    if (['circle', 'xor', 'spiral', 'regression', 'outliers', 'cfd'].indexOf(dataset) < 0) throw new Error('Unsupported dataset.');
    if (classification ? lossName !== 'bce' : ['mse', 'mae'].indexOf(lossName) < 0) throw new Error('The selected loss is incompatible with this task.');
    if (!Number.isFinite(learningRate) || learningRate <= 0) throw new Error('Learning rate must be positive and finite.');
    if (!Number.isFinite(seed)) throw new Error('Seed must be finite.');

    // 数据生成、集合划分和参数初始化使用独立随机流，不随激活函数、损失或学习率改变。
    var dataSeed = ((seed >>> 0) ^ 0x9E3779B9) >>> 0;
    var splitSeed = ((seed >>> 0) ^ 0x85EBCA6B) >>> 0;
    var generated = dataset === 'cfd' ? cfdDataset(seed >>> 0) : null;
    var splits = generated ? generated.splits : splitData(makeData(dataset, seededRandom(dataSeed)), classification, seededRandom(splitSeed));
    var data = splits.train;
    var metadata = generated ? generated.metadata : {
      dataVersion: DATA_VERSION,
      splitVersion: SPLIT_VERSION,
      stratified: classification,
      dataSeed: dataSeed,
      splitSeed: splitSeed,
      normalization: 'none',
      description: dataset === 'outliers' ? '160 synthetic points; 8 fixed indices receive alternating +1.6/-1.6 target corruptions before splitting.' : '160 deterministic synthetic points; no fitted normalization.'
    };
    var dataVersion = metadata.dataVersion || DATA_VERSION;
    var splitVersion = metadata.splitVersion || SPLIT_VERSION;
    var counts = { train: splits.train.length, validation: splits.validation.length, test: splits.test.length };
    var splitInfo = {
      total: counts.train + counts.validation + counts.test,
      train: counts.train, validation: counts.validation, test: counts.test,
      counts: counts,
      stratified: classification,
      dataVersion: dataVersion,
      splitVersion: splitVersion,
      metadata: copy(metadata),
      ids: {
        train: splits.train.map(function (s) { return s.id; }),
        validation: splits.validation.map(function (s) { return s.id; }),
        test: splits.test.map(function (s) { return s.id; })
      }
    };
    var random = seededRandom(seed >>> 0);
    var layers = [2].concat(hidden, [1]);
    var weights = [];
    var biases = [];
    // weights[层][目标神经元][来源神经元]；均匀初始化的尺度同时考虑输入与输出节点数。
    for (var layer = 0; layer < layers.length - 1; layer += 1) {
      var scale = Math.sqrt(6 / (layers[layer] + layers[layer + 1]));
      var matrix = [];
      var vector = [];
      for (var neuron = 0; neuron < layers[layer + 1]; neuron += 1) {
        var row = [];
        for (var input = 0; input < layers[layer]; input += 1) row.push((random() * 2 - 1) * scale);
        matrix.push(row);
        vector.push(0);
      }
      weights.push(matrix);
      biases.push(vector);
    }

    var engine = {
      layers: layers,
      weights: weights,
      biases: biases,
      data: data,
      splits: splits,
      splitInfo: splitInfo,
      dataVersion: dataVersion,
      splitVersion: splitVersion,
      engineVersion: VERSION,
      task: classification ? 'classification' : 'regression',
      outputActivation: classification ? 'sigmoid' : 'linear',
      loss: lossName,
      lossFunction: classification ? 'binary-cross-entropy-with-logits' : lossName,
      activation: activation,
      dataset: dataset,
      learningRate: learningRate,
      seed: seed >>> 0,
      stepCount: 0
    };
    var finalized = false;
    var testMetrics = null;
    Object.defineProperty(engine, 'finalized', { enumerable: true, get: function () { return finalized; } });
    Object.defineProperty(engine, 'testMetrics', { enumerable: true, get: function () { return testMetrics; } });

    function forward(values) {
      if (!Array.isArray(values) || values.length !== 2 || !values.every(Number.isFinite)) {
        throw new Error('Input must contain two finite numbers.');
      }
      var activations = [values.slice()];
      var zs = [];
      for (var l = 0; l < weights.length; l += 1) {
        var zLayer = [];
        var aLayer = [];
        for (var j = 0; j < weights[l].length; j += 1) {
          var z = biases[l][j];
          for (var i = 0; i < weights[l][j].length; i += 1) z += weights[l][j][i] * activations[l][i];
          zLayer.push(z);
          aLayer.push(l === weights.length - 1 ? (classification ? sigmoid(z) : z) : activate(z, activation));
        }
        zs.push(zLayer);
        activations.push(aLayer);
      }
      return { activations: activations, zs: zs };
    }

    function backward(sample, result) {
      var last = weights.length - 1;
      var deltas = new Array(weights.length);
      var residual = result.activations[last + 1][0] - sample.y;
      // 线性回归输出满足 d(e²)/dz=2e、d|e|/dz=sign(e)，残差为零时取 0。
      // 分类的 Sigmoid 与交叉熵合并求导后为预测概率减标签，不再额外乘 Sigmoid 导数。
      deltas[last] = [classification ? residual : lossName === 'mse' ? 2 * residual : Math.sign(residual)];
      for (var l = last - 1; l >= 0; l -= 1) {
        // 链式法则：先汇总下游误差信号，再乘当前神经元的局部激活导数。
        deltas[l] = [];
        for (var j = 0; j < layers[l + 1]; j += 1) {
          var upstream = 0;
          for (var k = 0; k < layers[l + 2]; k += 1) upstream += weights[l + 1][k][j] * deltas[l + 1][k];
          deltas[l][j] = upstream * derivative(result.zs[l][j], result.activations[l + 1][j], activation);
        }
      }
      var gradWeights = weights.map(function (matrix, l) {
        return matrix.map(function (row, j) {
          return row.map(function (_, i) { return deltas[l][j] * result.activations[l][i]; });
        });
      });
      return {
        deltas: deltas,
        gradWeights: gradWeights,
        gradBiases: deltas.map(function (values) { return values.slice(); })
      };
    }

    function sampleLoss(sample, result) {
      var last = result.zs.length - 1;
      if (classification) return binaryLoss(result.zs[last][0], sample.y);
      var residual = result.activations[last + 1][0] - sample.y;
      return lossName === 'mse' ? residual * residual : Math.abs(residual);
    }

    engine.forward = forward;
    engine.predict = function (values) {
      var result = forward(values);
      return result.activations[result.activations.length - 1][0];
    };
    engine.trace = function (index) {
      index = index === undefined ? 0 : index;
      if (!Number.isInteger(index) || index < 0 || index >= data.length) throw new Error('Sample index is out of range.');
      var sample = { id: data[index].id, x: data[index].x.slice(), y: data[index].y };
      if (data[index].groupId !== undefined) sample.groupId = data[index].groupId;
      var result = forward(sample.x);
      var gradients = backward(sample, result);
      return {
        step: engine.stepCount,
        index: index,
        sample: sample,
        prediction: result.activations[result.activations.length - 1][0],
        loss: sampleLoss(sample, result),
        activations: result.activations,
        zs: result.zs,
        deltas: gradients.deltas,
        gradWeights: gradients.gradWeights,
        gradBiases: gradients.gradBiases,
        gradientScope: 'single-sample',
        reduction: 'none',
        outputActivation: engine.outputActivation,
        lossFunction: engine.lossFunction,
        split: 'train'
      };
    };
    function evaluate(samples) {
      var loss = 0;
      var correct = 0;
      var absoluteError = 0;
      var squaredError = 0;
      for (var n = 0; n < samples.length; n += 1) {
        var result = forward(samples[n].x);
        var last = result.zs.length - 1;
        var prediction = result.activations[last + 1][0];
        var residual = prediction - samples[n].y;
        loss += sampleLoss(samples[n], result);
        absoluteError += Math.abs(residual);
        squaredError += residual * residual;
        if (classification && (prediction >= 0.5 ? 1 : 0) === samples[n].y) correct += 1;
      }
      return {
        step: engine.stepCount, loss: loss / samples.length,
        accuracy: classification ? correct / samples.length : null,
        mae: absoluteError / samples.length, rmse: Math.sqrt(squaredError / samples.length)
      };
    }
    engine.metrics = function (split) {
      split = split === undefined ? 'train' : split;
      if (split === 'test') throw new Error('Test metrics are available only through finalize().');
      if (split !== 'train' && split !== 'validation') throw new Error('Unknown evaluation split.');
      return evaluate(splits[split]);
    };
    engine.finalize = function () {
      // 首次终评缓存测试指标并冻结训练；重复调用只返回缓存，不重新评价测试集。
      if (!finalized) {
        var result = evaluate(splits.test);
        if (!Number.isFinite(result.loss) || !Number.isFinite(result.mae) || !Number.isFinite(result.rmse)) throw new Error('Cannot finalize a model with non-finite test metrics.');
        testMetrics = Object.freeze(result);
        finalized = true;
      }
      return testMetrics;
    };
    engine.step = function () {
      if (finalized) throw new Error('This experiment is finalized. Create a new experiment to train again.');
      if (!Number.isFinite(engine.learningRate) || engine.learningRate <= 0) throw new Error('Learning rate must be positive and finite.');
      var batchWeights = weights.map(function (matrix) {
        return matrix.map(function (row) { return row.map(function () { return 0; }); });
      });
      var batchBiases = biases.map(function (vector) { return vector.map(function () { return 0; }); });
      // 全部训练样本在同一组参数上求梯度；先取全批次平均，再统一更新参数。
      for (var n = 0; n < data.length; n += 1) {
        var gradients = backward(data[n], forward(data[n].x));
        for (var l = 0; l < weights.length; l += 1) {
          for (var j = 0; j < weights[l].length; j += 1) {
            batchBiases[l][j] += gradients.gradBiases[l][j] / data.length;
            for (var i = 0; i < weights[l][j].length; i += 1) batchWeights[l][j][i] += gradients.gradWeights[l][j][i] / data.length;
          }
        }
      }
      for (var updateLayer = 0; updateLayer < weights.length; updateLayer += 1) {
        for (var updateNeuron = 0; updateNeuron < weights[updateLayer].length; updateNeuron += 1) {
          biases[updateLayer][updateNeuron] -= engine.learningRate * batchBiases[updateLayer][updateNeuron];
          for (var updateInput = 0; updateInput < weights[updateLayer][updateNeuron].length; updateInput += 1) {
            weights[updateLayer][updateNeuron][updateInput] -= engine.learningRate * batchWeights[updateLayer][updateNeuron][updateInput];
          }
        }
      }
      engine.stepCount += 1;
      return engine.metrics();
    };

    engine.exportState = function () {
      return {
        engineVersion: VERSION, dataVersion: dataVersion, splitVersion: splitVersion,
        config: { hidden: hidden.slice(), activation: activation, dataset: dataset, loss: lossName, learningRate: engine.learningRate, seed: seed >>> 0 },
        weights: copy(weights), biases: copy(biases), stepCount: engine.stepCount,
        finalized: finalized, testMetrics: testMetrics ? copy(testMetrics) : null
      };
    };
    engine.loadState = function (state) {
      if (finalized) throw new Error('A finalized experiment cannot load another state. Create a new experiment first.');
      var invalid = function () { throw new Error('Incompatible or invalid engine state.'); };
      if (!state || state.engineVersion !== VERSION || state.dataVersion !== dataVersion || state.splitVersion !== splitVersion) invalid();
      var config = state.config;
      if (!config || JSON.stringify(config.hidden) !== JSON.stringify(hidden) || config.activation !== activation || config.dataset !== dataset || config.loss !== lossName || config.seed !== (seed >>> 0) || !Number.isFinite(config.learningRate) || config.learningRate <= 0) invalid();
      if (!Number.isInteger(state.stepCount) || state.stepCount < 0 || typeof state.finalized !== 'boolean') invalid();
      if (!Array.isArray(state.weights) || state.weights.length !== weights.length || !Array.isArray(state.biases) || state.biases.length !== biases.length) invalid();
      weights.forEach(function (matrix, l) {
        if (!Array.isArray(state.weights[l]) || state.weights[l].length !== matrix.length || !Array.isArray(state.biases[l]) || state.biases[l].length !== biases[l].length || !state.biases[l].every(Number.isFinite)) invalid();
        matrix.forEach(function (row, j) {
          if (!Array.isArray(state.weights[l][j]) || state.weights[l][j].length !== row.length || !state.weights[l][j].every(Number.isFinite)) invalid();
        });
      });
      if (state.finalized) {
        var metric = state.testMetrics;
        if (!metric || metric.step !== state.stepCount || !Number.isFinite(metric.loss) || metric.loss < 0 || !Number.isFinite(metric.mae) || metric.mae < 0 || !Number.isFinite(metric.rmse) || metric.rmse < 0 || (classification ? !Number.isFinite(metric.accuracy) || metric.accuracy < 0 || metric.accuracy > 1 : metric.accuracy !== null)) invalid();
      } else if (state.testMetrics !== null) invalid();
      // 全部版本、维度和有限数值检查通过后才写入，防止失败导入留下半更新状态。
      weights.forEach(function (matrix, l) { matrix.forEach(function (row, j) { row.forEach(function (_, i) { row[i] = state.weights[l][j][i]; }); }); });
      biases.forEach(function (vector, l) { vector.forEach(function (_, j) { vector[j] = state.biases[l][j]; }); });
      engine.learningRate = config.learningRate;
      engine.stepCount = state.stepCount;
      finalized = state.finalized;
      // 恢复冻结记录时直接复制已保存的终评缓存，不能通过再次终评重建它。
      testMetrics = finalized ? Object.freeze(copy(state.testMetrics)) : null;
      return engine;
    };
    return engine;
  }

  return { create: create, version: VERSION, dataVersion: DATA_VERSION, splitVersion: SPLIT_VERSION };
});
