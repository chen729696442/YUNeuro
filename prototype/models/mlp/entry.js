(function (root,factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../engine.js'));
  else (root.YUNModelPlugins = root.YUNModelPlugins || {}).mlp = factory(root.NeuroEngine);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';
  const copy = value => JSON.parse(JSON.stringify(value));
  function create(config) {
    if (config!==undefined && (!config || typeof config!=='object' || Array.isArray(config) || Object.keys(config).some(key=>!['dataset','width','activation','learningRate','seed'].includes(key)))) throw new Error('MLP 配置字段不受支持。');
    const cfg = {dataset:'circle',width:4,activation:'tanh',learningRate:.08,seed:42,...config};
    if (!['circle','xor','spiral','regression'].includes(cfg.dataset) || ![4,8].includes(cfg.width) || !['tanh','relu','sigmoid'].includes(cfg.activation) || ![.01,.03,.08].includes(cfg.learningRate) || ![42,7].includes(cfg.seed)) throw new Error('MLP 配置与输入规格不兼容。');
    const options = {hidden:[cfg.width,cfg.width-1],activation:cfg.activation,learningRate:cfg.learningRate,dataset:cfg.dataset,seed:cfg.seed,loss:cfg.dataset==='regression'?'mse':'bce'};
    let engine = Engine.create(options), exposure = 0, disposed = false;
    const parameterCount = () => engine.weights.flat(2).length+engine.biases.flat().length;
    const session = {
      describe: () => ({id:'mlp',version:'1.0.0',config:copy(cfg),splitInfo:copy(engine.splitInfo),parameterCount:engine.weights.flat(2).length+engine.biases.flat().length,task:engine.task,optimizer:'SGD；全训练集平均梯度'}),
      trainStep: () => {if(engine.stepCount>=10000)throw new Error('已达到 10,000 次更新上限。');return engine.step();},
      trainingContext: () => {const indices=Array.from({length:engine.splitInfo.train},(_,index)=>index);return {kind:'full',optimizer:'SGD',next:{indices:indices.slice(),count:indices.length},last:engine.stepCount>0?{indices:indices.slice(),count:indices.length,parameterStep:engine.stepCount-1}:null};},
      predict: input => {if(!Array.isArray(input)||input.length!==2||!Array.from(input).every(Number.isFinite))throw new Error('MLP 输入必须是两个有限数值。');return engine.predict(input);},
      metrics: (split='train') => ({...engine.metrics(split),count:engine.splitInfo[split],parameterCount:parameterCount(),finalized:engine.finalized}),
      finalizeTest() { const result = engine.finalize(); exposure = Math.max(1,exposure); return copy(result); },
      observe(index = 0,split='train') {
        if(split!=='train')throw new Error('MLP 适配器只开放训练样本观察；测试指标通过冻结终评获取。');
        const t = engine.trace(index), nodes = [], edges = [], layerLabels = {};
        t.activations.forEach((_,l)=>{layerLabels[l]=l===0?'输入特征':l===t.activations.length-1?'输出':'隐藏层 '+l;});
        t.activations.forEach((layer,l) => layer.forEach((value,j) => nodes.push({id:l+'-'+j,label:l===0?'输入 '+(j+1):l===t.activations.length-1?'输出':'神经元 '+(j+1),layer:l,value})));
        engine.weights.forEach((matrix,l) => matrix.forEach((row,j) => row.forEach((weight,i) => edges.push({source:l+'-'+i,target:(l+1)+'-'+j,weight,kind:'parameter',label:'参数权重'}))));
        return {graph:{nodes,edges,layerLabels,axisNote:'横向为网络层；节点显示当前样本的激活，连线显示可训练权重。',edgeValueLabel:'连接权重（当前参数）'},sample:{input:t.sample.x,target:t.sample.y,prediction:t.prediction},tensors:[
          {label:'选定样本的隐藏层激活',shape:[cfg.width],values:t.activations[1],scope:'当前参数；训练样本 #'+index},
          {label:'第一层权重',shape:[cfg.width,2],values:engine.weights[0].flat(),scope:'当前参数'},
          {label:'第一层单样本梯度',shape:[cfg.width,2],values:t.gradWeights[0].flat(),scope:'单样本梯度；实际更新使用全训练集平均梯度'}
        ]};
      },
      checkpoint: () => ({format:'yuneuro-model-session',version:1,modelId:'mlp',modelVersion:'1.0.0',config:copy(cfg),state:engine.exportState(),finalized:engine.finalized,testExposure:exposure,testMetrics:engine.exportState().testMetrics}),
      restore(snapshot) {
        if(engine.finalized && !snapshot?.finalized)throw new Error('不能通过恢复旧检查点解除终评冻结。');
        if (!snapshot || snapshot.format!=='yuneuro-model-session' || snapshot.version!==1 || snapshot.modelId!=='mlp' || snapshot.modelVersion!=='1.0.0' || JSON.stringify(snapshot.config)!==JSON.stringify(cfg) || !Number.isInteger(snapshot.testExposure) || snapshot.testExposure<0 || snapshot.finalized!==snapshot.state?.finalized || (snapshot.finalized && snapshot.testExposure<1)) throw new Error('MLP 检查点不兼容。');
        const candidate = Engine.create(options); candidate.loadState(snapshot.state);
        if (JSON.stringify(snapshot.testMetrics)!==JSON.stringify(snapshot.state.testMetrics)) throw new Error('MLP 终评缓存不一致。');
        engine = candidate; exposure = Math.max(exposure,snapshot.testExposure); return this;
      },
      dispose() { disposed=true; }
    };
    // 适配层承担输入与生命周期校验，旧引擎数值实现保持原样。
    for(const key of Object.keys(session)){
      if(key==='dispose')continue;
      const method=session[key];session[key]=function(...args){if(disposed)throw new Error('该模型会话已经释放。');return method.apply(this,args);};
    }
    return session;
  }
  return {id:'mlp',create};
});
