/* 小型单层双头因果 Transformer；注意力只是计算权重，不作为因果解释证据。 */
(function (root, factory) {
  'use strict';
  var plugin = factory(
    typeof module === 'object' && module.exports ? require('../../model-core.js') : root.YUNModelCore,
    typeof module === 'object' && module.exports ? require('../_shared/sequence-data.js') : root.YUNSequenceData
  );
  if (typeof module === 'object' && module.exports) module.exports = plugin;
  if (root) {root.YUNModelPlugins = root.YUNModelPlugins || {}; root.YUNModelPlugins.transformer = plugin;}
})(typeof window !== 'undefined' ? window : globalThis, function (Core, Data) {
  'use strict';
  function create(options) {
    if (options !== undefined && (!options || typeof options !== 'object' || Array.isArray(options))) throw new Error('Transformer 配置必须是字段对象。');
    if (options && Object.keys(options).some(function (key) {return !['modelWidth','learningRate','seed'].includes(key);})) throw new Error('Transformer 配置含不支持的字段；本插件固定使用独立正弦序列案例。');
    var config = Object.assign({modelWidth:4, learningRate:.01, seed:42}, options || {});
    if (![4,6].includes(config.modelWidth)) throw new Error('Transformer 模型宽度只支持 4 或 6，并固定为双头。');
    if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 4294967295) throw new Error('初始化种子必须是 32 位非负整数。');
    if (!Number.isFinite(config.learningRate) || config.learningRate <= 0 || config.learningRate > .1) throw new Error('学习率须大于 0 且不超过 0.1。');
    var D = config.modelWidth, heads = 2, headWidth = D / heads, F = D * 2;
    var random = Core.seededRandom(config.seed), parameters = [];
    function parameter(label, constant, scale) {
      var value = new Core.Value(constant === undefined ? (random()*2-1)*(scale || Math.sqrt(1/D)) : constant, label);
      parameters.push(value); return value;
    }
    function vector(name, count, constant) {return Array.from({length:count},function (_,i) {return parameter(name+'.'+i,constant);});}
    function matrix(name, rows, columns) {return Array.from({length:rows},function (_,i) {return Array.from({length:columns},function (_,j) {return parameter(name+'.'+i+'.'+j,undefined,Math.sqrt(1/columns));});});}
    var embedding = vector('embedding',D), embeddingBias = vector('embedding.bias',D,0);
    var Wq = matrix('attention.q',D,D), Wk = matrix('attention.k',D,D), Wv = matrix('attention.v',D,D), Wo = matrix('attention.output',D,D);
    var norm1 = {gamma:vector('norm1.gamma',D,1),beta:vector('norm1.beta',D,0)};
    var norm2 = {gamma:vector('norm2.gamma',D,1),beta:vector('norm2.beta',D,0)};
    var W1 = matrix('ffn.input',F,D), b1 = vector('ffn.input.bias',F,0), W2 = matrix('ffn.output',D,F), b2 = vector('ffn.output.bias',D,0);
    var readout = vector('readout',D), readoutBias = parameter('readout.bias',0);
    function linear(values, weights, bias) {
      return weights.map(function (row,j) {
        var sum = bias ? bias[j] : new Core.Value(0);
        for (var k=0;k<values.length;k+=1) sum = sum.add(row[k].mul(values[k]));
        return sum;
      });
    }
    function layerNorm(values, norm) {
      var mean = Core.mean(values);
      var variance = Core.mean(values.map(function (value) {return value.sub(mean).pow(2);}));
      var denominator = variance.add(1e-5).sqrt();
      return values.map(function (value,j) {return value.sub(mean).div(denominator).mul(norm.gamma[j]).add(norm.beta[j]);});
    }
    function forward(input) {
      Data.checkInput(input);
      var tokens = input.map(function (x,t) {
        return embedding.map(function (w,j) {
          var angle = t / Math.pow(10000,2*Math.floor(j/2)/D);
          var position = j%2===0 ? Math.sin(angle) : Math.cos(angle);
          return w.mul(x).add(embeddingBias[j]).add(position);
        });
      });
      var queries = tokens.map(function (x) {return linear(x,Wq);});
      var keys = tokens.map(function (x) {return linear(x,Wk);});
      var values = tokens.map(function (x) {return linear(x,Wv);});
      var attention = Array.from({length:heads},function () {return [];});
      var contexts = [];
      var representations = tokens.map(function (token,t) {
        var concatenated = [];
        for (var head=0;head<heads;head+=1) {
          var scores = [];
          // 只允许看当前位置及过去位置；掩码位置的权重严格为 0。
          for (var source=0;source<=t;source+=1) {
            var score = new Core.Value(0);
            for (var dim=0;dim<headWidth;dim+=1) score = score.add(queries[t][head*headWidth+dim].mul(keys[source][head*headWidth+dim]));
            scores.push(score.div(Math.sqrt(headWidth)));
          }
          var maximum = Math.max.apply(null,scores.map(function (v) {return v.data;}));
          var exponentials = scores.map(function (score) {return score.sub(maximum).exp();});
          var total = Core.sum(exponentials);
          var probabilities = exponentials.map(function (e) {return e.div(total);});
          attention[head].push(Array.from({length:6},function (_,s) {return s<=t ? probabilities[s].data : 0;}));
          for (var channel=0;channel<headWidth;channel+=1) {
            var context = new Core.Value(0);
            for (var time=0;time<=t;time+=1) context = context.add(probabilities[time].mul(values[time][head*headWidth+channel]));
            concatenated.push(context);
          }
        }
        contexts.push(concatenated.map(function (value) {return value.data;}));
        var projected = linear(concatenated,Wo);
        var normalized = layerNorm(token.map(function (value,j) {return value.add(projected[j]);}),norm1);
        var ff = linear(normalized,W1,b1).map(function (value) {return value.tanh();});
        var ffOutput = linear(ff,W2,b2);
        return layerNorm(normalized.map(function (value,j) {return value.add(ffOutput[j]);}),norm2);
      });
      var prediction = readoutBias;
      for (var j=0;j<D;j+=1) prediction = prediction.add(readout[j].mul(representations[5][j]));
      return {prediction:prediction, attention:attention, positions:tokens.map(function (row) {return row.map(function (v) {return v.data;});}), representations:representations.map(function (row) {return row.map(function (v) {return v.data;});}), contexts:contexts};
    }
    var session = new Core.SupervisedSession({
      id:'transformer',version:'1.0.0',config:config,dataVersion:Data.version,splits:Data.create(),parameters:parameters,
      learningRate:config.learningRate,batchSize:4,classification:false,gradientClip:5,
      predict:function (input) {return forward(input).prediction.data;},
      loss:function (sample) {return forward(sample.x).prediction.sub(sample.y).pow(2);},
      evaluate:function (sample) {var prediction=forward(sample.x).prediction.data;return {prediction:prediction,loss:Math.pow(prediction-sample.y,2)};},
      describe:function () {return {name:'小型 Transformer',architecture:'单层双头因果 Transformer + 线性读出',inputShape:[6,1],outputShape:[1],optimizer:'SGD',loss:'MSE',datasetKey:'sine-sequence-v1',note:'包含正弦位置编码、因果双头注意力、残差、层归一化和 Tanh 前馈层；不是语言大模型。'};},
      observe:function (sample) {
        var result = forward(sample.x),nodes=[],edges=[];
        for (var t=0;t<6;t+=1) nodes.push({id:'token'+t,label:'位置 '+(t+1),layer:0,value:sample.x[t]});
        for (var head=0;head<heads;head+=1) {
          var headValues=result.contexts[5].slice(head*headWidth,(head+1)*headWidth);
          nodes.push({id:'head'+head,label:'头 '+(head+1)+' 上下文均值',layer:1,value:headValues.reduce(function (a,b) {return a+b;},0)/headWidth});
          for(var source=0;source<6;source+=1) edges.push({source:'token'+source,target:'head'+head,weight:result.attention[head][5][source],kind:'attention',label:'末位置注意力系数'});
        }
        for(var dim=0;dim<D;dim+=1) {
          nodes.push({id:'representation'+dim,label:'表示 '+(dim+1),layer:2,value:result.representations[5][dim]});
          for(var h=0;h<heads;h+=1) edges.push({source:'head'+h,target:'representation'+dim,kind:'structure',label:'投影、残差与前馈'});
        }
        nodes.push({id:'prediction',label:'下一步预测',layer:3,value:result.prediction.data});
        for(var d=0;d<D;d+=1) edges.push({source:'representation'+d,target:'prediction',weight:readout[d].data,kind:'parameter',label:'线性读出权重'});
        return {graph:{nodes:nodes,edges:edges,layerLabels:{0:'输入位置 1–6',1:'末位置双头',2:'末位置表示',3:'下一步读出'},axisNote:'图中注意力仅对应查询位置 t=6；完整查询位置与来源位置的关系见 6×6 注意力张量。',edgeValueLabel:'注意力系数／读出权重；其余为结构关系'},tensors:[
          {label:'输入序列',shape:[6,1],values:sample.x.slice(),axes:['时间步','特征'],scope:'所选独立序列'},
          {label:'嵌入与位置编码',shape:[6,D],values:result.positions.flat(),axes:['时间步','模型维度'],scope:'所选独立序列'},
          {label:'注意力（头 1）',shape:[6,6],values:result.attention[0].flat(),axes:['查询位置','来源位置'],scope:'含因果掩码；每行权重和为 1'},
          {label:'注意力（头 2）',shape:[6,6],values:result.attention[1].flat(),axes:['查询位置','来源位置'],scope:'计算权重，不提供因果解释'},
          {label:'最终层表示',shape:[6,D],values:result.representations.flat(),axes:['时间步','模型维度'],scope:'前馈、残差与层归一化之后'},
          {label:'预测与目标',shape:[2],values:[result.prediction.data,sample.y],axes:['预测、目标'],scope:'下一时间步'}
        ]};
      }
    });
    Object.defineProperty(session,'debug',{value:{parameters:parameters,loss:function (sample) {return forward(sample.x).prediction.sub(sample.y).pow(2);},forward:forward}});
    return session;
  }
  return {id:'transformer',create:create};
});
