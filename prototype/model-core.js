/* 小模型共用的标量自动微分与实验会话；只在浏览器本机计算，不请求训练服务。 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.YUNModelCore = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  var recording = true;
  function finite(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error((label || '计算结果') + '必须是有限数值。');
    return value;
  }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(function (key) { return JSON.stringify(key) + ':' + stable(value[key]); }).join(',') + '}';
    return JSON.stringify(value);
  }
  function Value(data, label) {
    this.data = finite(data);
    this.grad = 0;
    this.label = label || '';
    this.parents = [];
    this.requiresGrad = recording;
    this._backward = function () {};
  }
  function asValue(value) {
    if (value instanceof Value) return value;
    var result = new Value(value);
    result.requiresGrad = false;
    return result;
  }
  function operation(data, parents, backward) {
    var result = new Value(data);
    result.requiresGrad = recording && parents.some(function (parent) { return parent.requiresGrad; });
    if (result.requiresGrad) {
      result.parents = parents.filter(function (parent) { return parent.requiresGrad; });
      result._backward = function () { backward(result.grad); };
    }
    return result;
  }
  Value.prototype.add = function (other) {
    var a = this, b = asValue(other);
    return operation(a.data + b.data, [a, b], function (gradient) { if (a.requiresGrad) a.grad += gradient; if (b.requiresGrad) b.grad += gradient; });
  };
  Value.prototype.neg = function () {
    var a = this;
    return operation(-a.data, [a], function (gradient) { a.grad -= gradient; });
  };
  Value.prototype.sub = function (other) { return this.add(asValue(other).neg()); };
  Value.prototype.mul = function (other) {
    var a = this, b = asValue(other), av = a.data, bv = b.data;
    return operation(av * bv, [a, b], function (gradient) { if (a.requiresGrad) a.grad += bv * gradient; if (b.requiresGrad) b.grad += av * gradient; });
  };
  Value.prototype.pow = function (exponent) {
    var a = this, value = a.data;
    finite(exponent, '指数');
    return operation(Math.pow(value, exponent), [a], function (gradient) { a.grad += (exponent === 0 ? 0 : exponent * Math.pow(value, exponent - 1)) * gradient; });
  };
  Value.prototype.div = function (other) { return this.mul(asValue(other).pow(-1)); };
  Value.prototype.sqrt = function () { return this.pow(0.5); };
  Value.prototype.tanh = function () {
    var a = this, value = Math.tanh(a.data);
    return operation(value, [a], function (gradient) { a.grad += (1 - value * value) * gradient; });
  };
  Value.prototype.sigmoid = function () {
    var a = this, value = a.data >= 0 ? 1 / (1 + Math.exp(-a.data)) : Math.exp(a.data) / (1 + Math.exp(a.data));
    return operation(value, [a], function (gradient) { a.grad += value * (1 - value) * gradient; });
  };
  Value.prototype.relu = function () {
    var a = this, value = a.data;
    return operation(Math.max(0, value), [a], function (gradient) { a.grad += (value > 0 ? 1 : 0) * gradient; });
  };
  Value.prototype.exp = function () {
    var a = this, value = Math.exp(a.data);
    return operation(value, [a], function (gradient) { a.grad += value * gradient; });
  };
  Value.prototype.log = function () {
    var a = this, value = a.data;
    return operation(Math.log(value), [a], function (gradient) { a.grad += gradient / value; });
  };
  Value.prototype.softplus = function () {
    var a = this, value = a.data;
    var sigmoid = value >= 0 ? 1 / (1 + Math.exp(-value)) : Math.exp(value) / (1 + Math.exp(value));
    return operation(Math.max(value, 0) + Math.log1p(Math.exp(-Math.abs(value))), [a], function (gradient) { a.grad += sigmoid * gradient; });
  };
  Value.prototype.backward = function () {
    // 用显式栈遍历，避免时间展开或注意力图使 JavaScript 递归栈溢出。
    var stack = [[this, false]], visited = new Set(), order = [];
    while (stack.length) {
      var item = stack.pop(), value = item[0];
      if (item[1]) { order.push(value); continue; }
      if (visited.has(value)) continue;
      visited.add(value);
      stack.push([value, true]);
      for (var i = value.parents.length - 1; i >= 0; i -= 1) stack.push([value.parents[i], false]);
    }
    // 中间节点每次反传重置，参数梯度由会话在批次开始前统一清零。
    order.forEach(function (value) { if (value.parents.length) value.grad = 0; });
    this.grad = 1;
    for (var index = order.length - 1; index >= 0; index -= 1) order[index]._backward();
  };
  function withNoGrad(callback) {
    var previous = recording;
    recording = false;
    try { return callback(); } finally { recording = previous; }
  }
  function sum(values) { return values.reduce(function (total, value) { return total.add(value); }, asValue(0)); }
  function mean(values) {
    if (!values.length) throw new Error('不能对空数组求均值。');
    return sum(values).div(values.length);
  }
  function seededRandom(seed) {
    var state = seed >>> 0;
    var random = function () {
      state = (state + 0x6D2B79F5) | 0;
      var value = Math.imul(state ^ (state >>> 15), 1 | state);
      value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    random.state = function () { return state >>> 0; };
    return random;
  }
  function SupervisedSession(options) {
    var self = this;
    if (!options || typeof options.loss !== 'function' || typeof options.predict !== 'function') throw new Error('模型缺少损失或预测实现。');
    this.options = options;
    this.id = options.id;
    this.version = options.version || '1.0.0';
    this.config = clone(options.config || {});
    this.splits = options.splits;
    ['train', 'validation', 'test'].forEach(function (split) { if (!Array.isArray(self.splits[split]) || !self.splits[split].length) throw new Error('模型缺少独立的' + split + '数据。'); });
    this.parameters = options.parameters;
    if (!Array.isArray(this.parameters) || !this.parameters.length || this.parameters.some(function (value) { return !(value instanceof Value); })) throw new Error('模型参数格式错误。');
    this.learningRate = finite(options.learningRate === undefined ? this.config.learningRate : options.learningRate, '学习率');
    if (this.learningRate <= 0 || this.learningRate > 1) throw new Error('学习率必须大于 0 且不超过 1。');
    this.batchSize = options.batchSize || 4;
    this.maxSteps = options.maxSteps || 10000;
    this.gradientClip = options.gradientClip || 5;
    this.step = 0;
    this.cursor = 0;
    this.finalized = false;
    this.testMetrics = null;
    this.testExposure = 0;
    this.disposed = false;
    this.lastGradients = this.parameters.map(function () { return 0; });
    this._lastUpdateTrace = null;
    this._metricCache = {};
    this.history = [];
    this.history.push(this._historyPoint());
  }
  SupervisedSession.prototype._assertAlive = function () { if (this.disposed) throw new Error('实验计算资源已释放，请从检查点重新创建。'); };
  SupervisedSession.prototype.describe = function () {
    var custom = typeof this.options.describe === 'function' ? this.options.describe() : (this.options.describe || {});
    var splitInfo = {train:this.splits.train.length, validation:this.splits.validation.length, test:this.splits.test.length};
    splitInfo.total = splitInfo.train + splitInfo.validation + splitInfo.test;
    return Object.assign({}, custom, {id:this.id, version:this.version, config:clone(this.config), parameterCount:this.parameters.length, splitInfo:splitInfo, task:this.options.classification ? 'classification' : 'regression', optimizer:'SGD', batchSize:this.batchSize, gradientClip:this.gradientClip, sampling:'cyclic-train-v1'});
  };
  SupervisedSession.prototype.predict = function (input) {
    this._assertAlive();
    var self = this;
    return withNoGrad(function () { return finite(self.options.predict(input), '预测'); });
  };
  SupervisedSession.prototype._metrics = function (split) {
    var self = this;
    if (!this.splits[split]) throw new Error('未知数据子集。');
    if (this._metricCache[split]) return clone(this._metricCache[split]);
    var loss = 0, error = 0, correct = 0;
    withNoGrad(function () {
      self.splits[split].forEach(function (sample) {
        var evaluated = self.options.evaluate ? self.options.evaluate(sample) : {prediction:self.options.predict(sample.x), loss:self.options.loss(sample).data};
        var prediction = finite(evaluated.prediction, '预测');
        loss += finite(evaluated.loss instanceof Value ? evaluated.loss.data : evaluated.loss, '损失');
        error += Math.pow(prediction - sample.y, 2);
        if ((prediction >= 0.5 ? 1 : 0) === sample.y) correct += 1;
      });
    });
    var count = this.splits[split].length;
    var result = {step:this.step, loss:loss / count, rmse:Math.sqrt(error / count), count:count, parameterCount:this.parameters.length, finalized:this.finalized};
    if (this.options.classification) result.accuracy = correct / count;
    this._metricCache[split] = result;
    return clone(result);
  };
  SupervisedSession.prototype.metrics = function (split) {
    this._assertAlive();
    split = split || 'train';
    if (split === 'test') {
      if (!this.finalized) throw new Error('测试集仅在冻结后的最终评估中使用。');
      return clone(this.testMetrics);
    }
    return this._metrics(split);
  };
  SupervisedSession.prototype._historyPoint = function () { return Object.assign({}, this.metrics('train'), {validation:this.metrics('validation')}); };
  SupervisedSession.prototype.trainingContext = function () {
    this._assertAlive();
    var count=Math.min(this.batchSize,this.splits.train.length), total=this.splits.train.length;
    var indices=function (start) { return Array.from({length:count},function (_,index) { return (start+index)%total; }); };
    return {kind:'batch',optimizer:'SGD',next:{indices:indices(this.cursor),count:count},last:this.step>0?{indices:indices((this.cursor-count+total)%total),count:count,parameterStep:this.step-1}:null};
  };
  SupervisedSession.prototype.lastUpdateTrace = function () {
    this._assertAlive();
    return clone(this._lastUpdateTrace);
  };
  SupervisedSession.prototype.trainStep = function () {
    this._assertAlive();
    if (this.finalized) throw new Error('该实验已经冻结，不能继续训练。');
    if (this.step >= this.maxSteps) throw new Error('已达到此小模型的更新步数上限。');
    var self = this, losses = [], nextCursor = this.cursor;
    var before=this.parameters.map(function (value) { return value.data; }), sampleIndices=[], fromStep=this.step;
    this.parameters.forEach(function (value) { value.grad = 0; });
    for (var i = 0; i < Math.min(this.batchSize, this.splits.train.length); i += 1) {
      sampleIndices.push(nextCursor);
      losses.push(this.options.loss(this.splits.train[nextCursor]));
      nextCursor = (nextCursor + 1) % this.splits.train.length;
    }
    var batchLoss=mean(losses);
    batchLoss.backward();
    var raw = this.parameters.map(function (value) { return finite(value.grad, '梯度'); });
    var norm = finite(Math.sqrt(raw.reduce(function (total, value) { return total + value * value; }, 0)), '梯度范数');
    var scale = norm > this.gradientClip ? this.gradientClip / norm : 1;
    var next = this.parameters.map(function (value, index) { return finite(value.data - self.learningRate * raw[index] * scale, '更新后参数'); });
    // 所有新值通过检查后才整体写入，数值异常不能留下半次更新。
    this.parameters.forEach(function (value, index) { value.data = next[index]; });
    this.lastGradients = raw;
    this.lastGradientNorm = norm;
    this.lastGradientScale = scale;
    this.cursor = nextCursor;
    this.step += 1;
    // 直接记录这一次真实更新的数值证据；只驻留内存，不进入检查点或重新训练生成。
    this._lastUpdateTrace={fromStep:fromStep,toStep:this.step,sampleIndices:sampleIndices,optimizer:'SGD',learningRate:this.learningRate,gradientClip:this.gradientClip,gradientNorm:norm,gradientScale:scale,batchLossBefore:batchLoss.data,parameters:this.parameters.map(function (value,index) {
      return {label:value.label,before:before[index],gradient:raw[index],appliedGradient:raw[index]*scale,after:next[index]};
    })};
    this._metricCache = {};
    var point = this._historyPoint();
    this.history.push(point);
    // 仅压缩绘图历史，不影响参数、步数或后续训练；保留初始点与最新点。
    if (this.history.length > 1001) this.history = this.history.filter(function (_, index, history) { return index % 2 === 0 || index === history.length - 1; });
    return clone(point);
  };
  SupervisedSession.prototype.finalizeTest = function () {
    this._assertAlive();
    if (this.finalized) return clone(this.testMetrics);
    // 先完成计算，成功后才进入冻结状态；重复查看返回同一缓存。
    var result = this._metrics('test');
    this.finalized = true;
    this.testExposure += 1;
    result.finalized = true;
    this.testMetrics = clone(result);
    this._metricCache = {};
    return clone(result);
  };
  SupervisedSession.prototype.observe = function (index, split) {
    this._assertAlive();
    split = split || 'train';
    if (split === 'test' && !this.finalized) throw new Error('训练中不能查看测试样本。');
    if (!this.splits[split]) throw new Error('未知数据子集。');
    index = index === undefined ? 0 : index;
    if (!Number.isInteger(index) || index < 0 || index >= this.splits[split].length) throw new Error('观察样本索引超出范围。');
    var self = this, sample = this.splits[split][index];
    var result = withNoGrad(function () { return self.options.observe ? self.options.observe(sample, index, split) : {}; });
    return Object.assign({}, result, {sample:{input:clone(sample.x), target:sample.y, prediction:this.predict(sample.x), index:index, split:split}, parameters:this.parameters.map(function (value) { return value.data; }), gradients:this.lastGradients.slice(), gradientScope:'上一次训练小批次的均值梯度（裁剪前）', gradientNorm:this.lastGradientNorm || 0, gradientScale:this.lastGradientScale === undefined ? 1 : this.lastGradientScale, step:this.step});
  };
  SupervisedSession.prototype.checkpoint = function () {
    this._assertAlive();
    return clone({format:'yuneuro-model-session', version:1, modelId:this.id, modelVersion:this.version, config:this.config, dataVersion:this.options.dataVersion, parameters:this.parameters.map(function (value) { return value.data; }), step:this.step, cursor:this.cursor, optimizer:{type:'sgd', learningRate:this.learningRate, gradientClip:this.gradientClip, batchSize:this.batchSize}, sampling:'cyclic-train-v1', randomState:{seed:this.config.seed, stochasticTraining:false}, history:this.history, finalized:this.finalized, testMetrics:this.testMetrics, testExposure:this.testExposure, lastGradients:this.lastGradients, lastGradientNorm:this.lastGradientNorm || 0, lastGradientScale:this.lastGradientScale === undefined ? 1 : this.lastGradientScale});
  };
  SupervisedSession.prototype.restore = function (snapshot) {
    this._assertAlive();
    var state = clone(snapshot);
    if (!state || state.format !== 'yuneuro-model-session' || state.version !== 1 || state.modelId !== this.id || state.modelVersion !== this.version || state.dataVersion !== this.options.dataVersion) throw new Error('存档版本或模型不匹配。');
    if (stable(state.config) !== stable(this.config)) throw new Error('存档配置不匹配，请按存档配置创建会话。');
    if (!Array.isArray(state.parameters) || state.parameters.length !== this.parameters.length) throw new Error('存档参数尺寸不匹配。');
    state.parameters.forEach(function (value) { finite(value, '存档参数'); });
    if (!Number.isInteger(state.step) || state.step < 0 || state.step > this.maxSteps || !Number.isInteger(state.cursor) || state.cursor < 0 || state.cursor >= this.splits.train.length) throw new Error('存档更新步数或批次游标错误。');
    if (!state.optimizer || state.optimizer.type !== 'sgd' || state.optimizer.learningRate !== this.learningRate || state.optimizer.batchSize !== this.batchSize || state.optimizer.gradientClip !== this.gradientClip || state.sampling !== 'cyclic-train-v1') throw new Error('存档优化器或采样版本不兼容。');
    if (typeof state.finalized !== 'boolean' || !Number.isInteger(state.testExposure) || state.testExposure < 0 || (state.finalized && state.testExposure < 1) || (!state.finalized && state.testMetrics !== null)) throw new Error('存档最终评估状态不一致。');
    if (this.finalized && !state.finalized) throw new Error('已冻结实验不能通过恢复旧检查点解除冻结，请新建实验并保留测试暴露记录。');
    function checkMetric(metric, expectedCount, expectedStep) {
      if (!metric || metric.count !== expectedCount || !Number.isInteger(metric.step) || metric.step < 0 || metric.step > expectedStep) throw new Error('存档指标范围不一致。');
      if (metric.parameterCount !== undefined && metric.parameterCount !== this.parameters.length) throw new Error('存档参数数量不一致。');
      ['loss','rmse'].forEach(function (name) { if (finite(metric[name], '存档指标') < 0) throw new Error('存档指标不得为负。'); });
      if (this.options.classification && (finite(metric.accuracy, '存档准确率') < 0 || metric.accuracy > 1)) throw new Error('存档准确率超出范围。');
    }
    if (state.finalized) {
      checkMetric.call(this, state.testMetrics, this.splits.test.length, state.step);
      if (state.testMetrics.step !== state.step || state.testMetrics.finalized !== true) throw new Error('终评缓存与冻结步数不一致。');
    }
    if (!Array.isArray(state.history) || !state.history.length || state.history.length > 1001) throw new Error('存档指标历史格式错误。');
    var previous = -1;
    state.history.forEach(function (point) {
      checkMetric.call(this, point, this.splits.train.length, state.step);
      checkMetric.call(this, point.validation, this.splits.validation.length, state.step);
      if (point.step <= previous || point.validation.step !== point.step) throw new Error('存档指标历史顺序错误。');
      previous = point.step;
    }, this);
    if (previous !== state.step) throw new Error('存档历史缺少当前更新。');
    if (!Array.isArray(state.lastGradients) || state.lastGradients.length !== this.parameters.length) throw new Error('存档梯度尺寸不匹配。');
    state.lastGradients.forEach(function (value) { finite(value, '存档梯度'); });
    if (finite(state.lastGradientNorm, '梯度范数') < 0 || finite(state.lastGradientScale, '梯度缩放') <= 0 || state.lastGradientScale > 1) throw new Error('存档梯度裁剪信息错误。');
    if (!state.randomState || state.randomState.seed !== this.config.seed || state.randomState.stochasticTraining !== false) throw new Error('存档随机状态不匹配。');
    // 所有字段通过校验后才替换，失败不会覆盖仍可运行的当前实验。
    this.parameters.forEach(function (value, index) { value.data = state.parameters[index]; value.grad = 0; });
    this.step = state.step;
    this.cursor = state.cursor;
    this.history = state.history;
    this.finalized = state.finalized;
    this.testMetrics = state.testMetrics;
    this.testExposure = Math.max(this.testExposure, state.testExposure);
    this.lastGradients = state.lastGradients;
    this.lastGradientNorm = state.lastGradientNorm;
    this.lastGradientScale = state.lastGradientScale;
    this._lastUpdateTrace = null;
    this._metricCache = {};
    return this;
  };
  SupervisedSession.prototype.dispose = function () { this.disposed = true; this._metricCache = {}; this._lastUpdateTrace = null; };
  return {Value:Value, sum:sum, mean:mean, withNoGrad:withNoGrad, seededRandom:seededRandom, SupervisedSession:SupervisedSession, clone:clone, stable:stable, version:'1.0.0'};
});
