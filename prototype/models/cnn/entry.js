/* 小型卷积网络：实际执行卷积、非线性、平均池化和二分类 SGD。 */
(function (root, factory) {
  'use strict';
  var core = typeof module === 'object' && module.exports ? require('../../model-core.js') : root.YUNModelCore;
  var plugin = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = plugin;
  if (root) { root.YUNModelPlugins = root.YUNModelPlugins || {}; root.YUNModelPlugins[plugin.id] = plugin; }
})(typeof window !== 'undefined' ? window : globalThis, function (Core) {
  'use strict';
  function configuration(input) {
    if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) throw new Error('CNN 配置必须是对象。');
    if (input && Object.keys(input).some(function (key) { return !['seed','learningRate','channels'].includes(key); })) throw new Error('CNN 配置含有未支持的字段；当前仅支持内置图像案例。');
    var config = Object.assign({seed:42, learningRate:0.08, channels:2}, input || {});
    if (![2,4].includes(config.channels)) throw new Error('CNN 仅支持 2 或 4 个卷积通道。');
    if (!Number.isInteger(config.seed) || config.seed < 1 || config.seed > 999999) throw new Error('随机种子必须是 1–999999 的整数。');
    if (!Number.isFinite(config.learningRate) || config.learningRate < 0.001 || config.learningRate > 0.3) throw new Error('CNN 学习率须在 0.001–0.3 之间。');
    return config;
  }
  function makeData(seed) {
    var random = Core.seededRandom(seed ^ 0x43A17), splits = {train:[],validation:[],test:[]};
    ['train','validation','test'].forEach(function (split) {
      var count = split === 'train' ? 32 : 12;
      for (var n = 0; n < count; n += 1) {
        var label = n % 2, position = 2 + Math.floor(random() * 4), pixels = [];
        for (var y = 0; y < 8; y += 1) for (var x = 0; x < 8; x += 1) {
          var active = label === 1 ? x === position && y >= 1 && y <= 6 : y === position && x >= 1 && x <= 6;
          pixels.push(Math.max(0, Math.min(1, (active ? 0.85 : 0.05) + (random() - 0.5) * 0.1)));
        }
        splits[split].push({x:pixels, y:label, id:split + '-image-' + n});
      }
    });
    return splits;
  }
  function create(input) {
    var config = configuration(input), random = Core.seededRandom(config.seed), parameters = [];
    function parameter(label, scale) {
      var value = new Core.Value((random() * 2 - 1) * scale, label);
      parameters.push(value);
      return value;
    }
    var kernels = Array.from({length:config.channels}, function (_, channel) { return Array.from({length:9}, function (_, index) { return parameter('卷积核' + channel + '[' + index + ']', 0.35); }); });
    var convBias = Array.from({length:config.channels}, function (_, channel) { return parameter('卷积偏置' + channel, 0.02); });
    var outputWeights = Array.from({length:config.channels * 9}, function (_, index) { return parameter('分类权重' + index, 0.2); });
    var outputBias = parameter('分类偏置', 0.02);
    function forward(inputData) {
      if (!Array.isArray(inputData) || inputData.length !== 64 || inputData.some(function (value) { return !Number.isFinite(value) || value < 0 || value > 1; })) throw new Error('CNN 输入必须是 64 个有限的 0–1 像素，表示 8×8 单通道图像。');
      var features = [], pooled = [], preactivations = [];
      for (var channel = 0; channel < config.channels; channel += 1) {
        var map = [], preactivationMap = [];
        for (var y = 0; y < 6; y += 1) for (var x = 0; x < 6; x += 1) {
          var value = convBias[channel];
          for (var ky = 0; ky < 3; ky += 1) for (var kx = 0; kx < 3; kx += 1) value = value.add(kernels[channel][ky * 3 + kx].mul(inputData[(y + ky) * 8 + x + kx]));
          preactivationMap.push(value.data);
          map.push(value.tanh());
        }
        features.push(map);
        preactivations.push(preactivationMap);
        for (var py = 0; py < 3; py += 1) for (var px = 0; px < 3; px += 1) pooled.push(Core.mean([map[py * 12 + px * 2],map[py * 12 + px * 2 + 1],map[py * 12 + px * 2 + 6],map[py * 12 + px * 2 + 7]]));
      }
      var logit = outputBias;
      for (var i = 0; i < pooled.length; i += 1) logit = logit.add(pooled[i].mul(outputWeights[i]));
      return {logit:logit, probability:logit.sigmoid(), features:features, pooled:pooled, preactivations:preactivations};
    }
    function loss(sample, result) { result = result || forward(sample.x); return result.logit.softplus().sub(result.logit.mul(sample.y)); }
    var session = new Core.SupervisedSession({
      id:'cnn', version:'1.0.0', config:config, dataVersion:'synthetic-lines-v1', splits:makeData(config.seed), parameters:parameters,
      classification:true, batchSize:4, learningRate:config.learningRate, gradientClip:5,
      predict:function (x) { return forward(x).probability.data; },
      loss:loss,
      evaluate:function (sample) { var result = forward(sample.x); return {prediction:result.probability.data, loss:loss(sample, result).data}; },
      describe:function () { return {name:'小型 CNN', architecture:'3×3 卷积 → Tanh → 2×2 平均池化 → Sigmoid', inputShape:[8,8,1], outputShape:[1], loss:'二元交叉熵', input:'8×8 单通道像素，0–1', labels:['横线','竖线'], limits:'内置合成图像；不代表自然图像识别能力。'}; },
      observe:function (sample) {
        var result = forward(sample.x), nodes = [{id:'image',label:'输入 8×8',layer:0,value:Core.mean(sample.x).data}], edges = [];
        for (var channel = 0; channel < config.channels; channel += 1) {
          nodes.push({id:'conv' + channel,label:'卷积通道 ' + (channel + 1) + ' 均值',layer:1,value:Core.mean(result.features[channel]).data});
          nodes.push({id:'pool' + channel,label:'池化 ' + (channel + 1) + ' 均值',layer:2,value:Core.mean(result.pooled.slice(channel * 9,channel * 9 + 9)).data});
          edges.push({source:'image',target:'conv' + channel,weight:Core.mean(kernels[channel]).data,kind:'aggregate',label:'卷积核参数均值'});
          edges.push({source:'conv' + channel,target:'pool' + channel,weight:1,kind:'structure',label:'2×2 平均池化（固定运算）'});
          edges.push({source:'pool' + channel,target:'output',weight:Core.mean(outputWeights.slice(channel * 9,channel * 9 + 9)).data,kind:'aggregate',label:'读出参数均值'});
        }
        nodes.push({id:'output',label:'竖线概率',layer:3,value:result.probability.data});
        var tensors = [{label:'输入图像',shape:[8,8],axes:['行','列'],values:sample.x.slice(),scope:'选定训练样本，像素 0–1'}];
        for (var index = 0; index < config.channels; index += 1) {
          tensors.push({label:'卷积核 ' + (index + 1),shape:[3,3],axes:['核行','核列'],values:kernels[index].map(function (value) { return value.data; }),scope:'当前参数'});
          tensors.push({label:'特征图 ' + (index + 1),shape:[6,6],axes:['行','列'],values:result.features[index].map(function (value) { return value.data; }),scope:'选定样本，Tanh 后'});
          tensors.push({label:'池化结果 ' + (index + 1),shape:[3,3],axes:['行','列'],values:result.pooled.slice(index * 9,index * 9 + 9).map(function (value) { return value.data; }),scope:'6×6 特征图经 2×2 平均池化，步长 2，得到 3×3'});
        }
        var explanation={kind:'cnn-local',input:sample.x.slice(),channels:Array.from({length:config.channels},function (_,channel) {
          return {kernel:kernels[channel].map(function (value) { return value.data; }),bias:convBias[channel].data,preactivation:result.preactivations[channel].slice(),activation:result.features[channel].map(function (value) { return value.data; }),pooled:result.pooled.slice(channel*9,channel*9+9).map(function (value) { return value.data; })};
        }),readout:{weights:outputWeights.map(function (value) { return value.data; }),bias:outputBias.data,pooled:result.pooled.map(function (value) { return value.data; }),logit:result.logit.data,probability:result.probability.data,target:sample.y,loss:loss(sample,result).data}};
        return {graph:{nodes:nodes,edges:edges,layerLabels:{0:'输入 8×8',1:'卷积 + Tanh 6×6',2:'平均池化 3×3',3:'概率读出'},axisNote:'横向为计算阶段；每个通道节点是张量均值，不代表单个像素。',edgeValueLabel:'卷积核／读出参数均值；池化边为结构关系'},tensors:tensors,explanation:explanation,summary:'通道节点显示均值；当前平均池化完整、无重叠覆盖特征图，池化前后整体均值相同，空间尺寸从 6×6 变为 3×3。每个通道共享一个 3×3 核；参数连线仅显示均值。'};
      }
    });
    // 数值核验入口只用于开发检查，界面观察使用 observe，不暴露假造的梯度。
    session.debug = {forward:forward, loss:loss};
    return session;
  }
  return {id:'cnn', create:create};
});
