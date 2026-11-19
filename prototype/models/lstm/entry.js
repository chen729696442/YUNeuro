/* 真实的单层小型 LSTM：门控与状态沿时间展开，所有参数参与自动微分。 */
(function (root, factory) {
  'use strict';
  var plugin = factory(
    typeof module === 'object' && module.exports ? require('../../model-core.js') : root.YUNModelCore,
    typeof module === 'object' && module.exports ? require('../_shared/sequence-data.js') : root.YUNSequenceData
  );
  if (typeof module === 'object' && module.exports) module.exports = plugin;
  if (root) {root.YUNModelPlugins = root.YUNModelPlugins || {}; root.YUNModelPlugins.lstm = plugin;}
})(typeof window !== 'undefined' ? window : globalThis, function (Core, Data) {
  'use strict';
  function create(options) {
    if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options))) throw new Error('LSTM 配置必须是字段对象。');
    if (options && Object.keys(options).some(function (key) {return !['hiddenSize','learningRate','seed'].includes(key);})) throw new Error('LSTM 配置含不支持的字段；本插件固定使用独立正弦序列案例。');
    var config = Object.assign({hiddenSize:4, learningRate:.03, seed:42}, options || {});
    if (![4,6].includes(config.hiddenSize)) throw new Error('LSTM 隐藏状态维度只支持 4 或 6。');
    if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 4294967295) throw new Error('初始化种子必须是 32 位非负整数。');
    if (!Number.isFinite(config.learningRate) || config.learningRate <= 0 || config.learningRate > .3) throw new Error('学习率须大于 0 且不超过 0.3。');
    var H = config.hiddenSize, random = Core.seededRandom(config.seed), parameters = [];
    function parameter(label, constant) {
      var value = new Core.Value(constant === undefined ? (random() * 2 - 1) * Math.sqrt(1 / (H + 1)) : constant, label);
      parameters.push(value); return value;
    }
    var gates = {};
    ['i','f','o','g'].forEach(function (name) {
      gates[name] = {
        input:Array.from({length:H}, function (_,j) {return parameter(name + '.input.' + j);}),
        recurrent:Array.from({length:H}, function (_,j) {return Array.from({length:H}, function (_,k) {return parameter(name + '.recurrent.' + j + '.' + k);});}),
        bias:Array.from({length:H}, function (_,j) {return parameter(name + '.bias.' + j, name === 'f' ? 1 : 0);})
      };
    });
    var output = Array.from({length:H}, function (_,j) {return parameter('readout.' + j);});
    var outputBias = parameter('readout.bias',0);
    function forward(input) {
      Data.checkInput(input);
      var hidden = Array.from({length:H}, function () {return new Core.Value(0);});
      var cell = Array.from({length:H}, function () {return new Core.Value(0);});
      var trace = {h:[], c:[], i:[], f:[], o:[], g:[]};
      for (var time = 0; time < input.length; time += 1) {
        var now = {};
        ['i','f','o','g'].forEach(function (name) {
          var gate = gates[name];
          now[name] = gate.input.map(function (w,j) {
            var sum = gate.bias[j].add(w.mul(input[time]));
            for (var k = 0; k < H; k += 1) sum = sum.add(gate.recurrent[j][k].mul(hidden[k]));
            return name === 'g' ? sum.tanh() : sum.sigmoid();
          });
        });
        cell = cell.map(function (old,j) {return now.f[j].mul(old).add(now.i[j].mul(now.g[j]));});
        hidden = cell.map(function (value,j) {return now.o[j].mul(value.tanh());});
        trace.h.push(hidden.map(function (v) {return v.data;}));
        trace.c.push(cell.map(function (v) {return v.data;}));
        ['i','f','o','g'].forEach(function (name) {trace[name].push(now[name].map(function (v) {return v.data;}));});
      }
      var prediction = outputBias;
      for (var j = 0; j < H; j += 1) prediction = prediction.add(output[j].mul(hidden[j]));
      return {prediction:prediction, trace:trace};
    }
    function tensor(label, values, scope) {
      return {label:label, shape:[6,H], values:values.flat(), axes:['时间步','隐藏维度'], scope:scope || '所选独立序列'};
    }
    var session = new Core.SupervisedSession({
      id:'lstm', version:'1.0.0', config:config, dataVersion:Data.version, splits:Data.create(), parameters:parameters,
      learningRate:config.learningRate, batchSize:4, classification:false, gradientClip:5,
      predict:function (input) {return forward(input).prediction.data;},
      loss:function (sample) {return forward(sample.x).prediction.sub(sample.y).pow(2);},
      evaluate:function (sample) {var prediction=forward(sample.x).prediction.data;return {prediction:prediction,loss:Math.pow(prediction-sample.y,2)};},
      describe:function () {return {name:'小型 LSTM', architecture:'单层 LSTM + 线性读出', inputShape:[6,1], outputShape:[1], optimizer:'SGD', loss:'MSE', datasetKey:'sine-sequence-v1', note:'每个样本来自独立生成的完整序列；相邻窗口不跨集合共享观测。'};},
      observe:function (sample) {
        var result = forward(sample.x), trace = result.trace;
        var nodes = [], edges = [], layerLabels = {6:'下一步读出'};
        for (var t = 0; t < 6; t += 1) {
          layerLabels[t]='t='+(t+1);
          nodes.push({id:'x' + t, label:'x' + (t+1), layer:t, value:sample.x[t]});
          nodes.push({id:'h' + t, label:'h' + (t+1) + ' 均值', layer:t, value:trace.h[t].reduce(function (a,b) {return a+b;},0)/H});
          edges.push({source:'x' + t, target:'h' + t, kind:'structure', label:'输入与门控'});
          if (t) edges.push({source:'h'+(t-1), target:'h'+t, kind:'structure', label:'状态传递（共享参数）'});
        }
        nodes.push({id:'prediction', label:'下一步预测', layer:6, value:result.prediction.data});
        edges.push({source:'h5', target:'prediction', kind:'structure', label:'线性读出'});
        return {graph:{nodes:nodes,edges:edges,layerLabels:layerLabels,axisNote:'横向是时间步，不是堆叠的网络层；所有时间步共享同一组 LSTM 参数，状态节点显示隐藏向量均值。',edgeValueLabel:'结构关系（不代表单个权重）'}, tensors:[
          {label:'输入序列',shape:[6,1],values:sample.x.slice(),axes:['时间步','特征'],scope:'所选独立序列'},
          tensor('隐藏状态 h',trace.h), tensor('细胞状态 c',trace.c), tensor('输入门 i',trace.i), tensor('遗忘门 f',trace.f), tensor('输出门 o',trace.o), tensor('候选状态 g',trace.g),
          {label:'预测与目标',shape:[2],values:[result.prediction.data,sample.y],axes:['预测、目标'],scope:'下一时间步'}
        ]};
      }
    });
    // 只为数值验证暴露标量损失；正常界面使用会话的公共训练与观察接口。
    Object.defineProperty(session,'debug',{value:{parameters:parameters,loss:function (sample) {return forward(sample.x).prediction.sub(sample.y).pow(2);},forward:forward}});
    return session;
  }
  return {id:'lstm',create:create};
});
