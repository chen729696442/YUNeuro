/* 小型 PINN：MLP 提供速度，解析坐标二阶导表达式再对网络参数自动反传。 */
(function (root, factory) {
  'use strict';
  var core = typeof module === 'object' && module.exports ? require('../../model-core.js') : root.YUNModelCore;
  var plugin = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = plugin;
  if (root) { root.YUNModelPlugins = root.YUNModelPlugins || {}; root.YUNModelPlugins.pinn = plugin; }
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this, function (Core) {
  'use strict';
  if (!Core || !Core.Value) throw new Error('PINN 需要先加载模型计算核心。');

  var VERSION = '1.0.0';
  var FORMAT = 'yuneuro-pinn-session';
  var DATA_VERSION = 'channel-nondimensional-v1';
  var SPLIT_VERSION = 'disjoint-collocation-v1';
  var DEFAULTS = { hidden:8, activation:'tanh', learningRate:0.01, boundaryWeight:2, seed:42, dataset:'channel-pinn' };
  var clone = function (value) { return JSON.parse(JSON.stringify(value)); };
  var isFiniteNumber = function (value) { return typeof value === 'number' && Number.isFinite(value); };
  var own = function (object, key) { return Object.prototype.hasOwnProperty.call(object, key); };

  function normalizeConfig(raw) {
    if (raw !== undefined && (!raw || typeof raw !== 'object' || Array.isArray(raw))) throw new Error('PINN 配置必须是对象。');
    var config = Object.assign({}, DEFAULTS, raw || {});
    Object.keys(config).forEach(function (key) { if (!own(DEFAULTS,key)) throw new Error('未知 PINN 配置：' + key); });
    if (![4,8,12].includes(config.hidden)) throw new Error('PINN 隐藏层仅支持 4、8 或 12 个神经元。');
    if (!isFiniteNumber(config.learningRate) || config.learningRate < 0.0001 || config.learningRate > 0.05) throw new Error('PINN 学习率必须在 0.0001 至 0.05 之间。');
    if (![1,2,5].includes(config.boundaryWeight)) throw new Error('PINN 边界损失权重仅支持 1、2 或 5。');
    if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 0xffffffff) throw new Error('PINN 随机种子必须是无符号 32 位整数。');
    if (config.activation !== 'tanh' || config.dataset !== 'channel-pinn') throw new Error('本 PINN 仅支持 Tanh 与固定平行板物理案例。');
    return config;
  }

  // 三组内部坐标使用互异的有理数网格；边界点是已知约束，不伪称未见测试数据。
  function makeCoordinates() {
    return {
      train:Array.from({length:17}, function (_,i) { return -1 + 2*(i+1)/18; }),
      validation:Array.from({length:19}, function (_,i) { return -1 + 2*(i+0.25)/19; }),
      test:Array.from({length:23}, function (_,i) { return -1 + 2*(i+0.75)/23; })
    };
  }

  function Session(config) {
    this.config = Object.freeze(normalizeConfig(config));
    var random = Core.seededRandom(this.config.seed);
    this._parameters = [];
    for (var i=0; i<this.config.hidden; i++) {
      this._parameters.push(new Core.Value((random()*2-1)*1.2,'w'+i));
      this._parameters.push(new Core.Value((random()*2-1)*0.6,'b'+i));
      this._parameters.push(new Core.Value((random()*2-1)/Math.sqrt(this.config.hidden),'v'+i));
    }
    this._parameters.push(new Core.Value(0,'output-bias'));
    this._coordinates = makeCoordinates();
    this.splitInfo = Object.freeze({ train:17, validation:19, test:23, total:59, boundary:2 });
    this._m = this._parameters.map(function () { return 0; });
    this._v = this._parameters.map(function () { return 0; });
    this._lastGradients = null;
    this.stepCount = 0;
    this.finalized = false;
    this.testMetrics = null;
    this.testExposure = 0;
    this._disposed = false;
  }

  Session.prototype._assertAlive = function () {
    if (this._disposed) throw new Error('PINN 会话已释放，请重新载入检查点。');
  };

  // t=tanh(wz+b)，d²t/dz²=-2w²t(1-t²)。这一步没有用参考解替代网络输出。
  Session.prototype._fieldNode = function (z) {
    var p = this._parameters;
    var u = p[p.length-1];
    var second = new Core.Value(0);
    for (var i=0;i<this.config.hidden;i++) {
      var w=p[i*3], b=p[i*3+1], v=p[i*3+2];
      var t=w.mul(z).add(b).tanh();
      u=u.add(v.mul(t));
      second=second.add(v.mul(w.pow(2)).mul(t).mul(new Core.Value(1).sub(t.pow(2))).mul(-2));
    }
    return {u:u,second:second};
  };

  Session.prototype._numericField = function (z) {
    var p=this._parameters;
    var u=p[p.length-1].data, first=0, second=0;
    var hidden=[];
    for (var i=0;i<this.config.hidden;i++) {
      var w=p[i*3].data, b=p[i*3+1].data, v=p[i*3+2].data;
      var t=Math.tanh(w*z+b), factor=1-t*t;
      hidden.push(t);
      u+=v*t;
      first+=v*w*factor;
      second+=-2*v*w*w*t*factor;
    }
    return {u:u,first:first,second:second,residual:second+2,hidden:hidden};
  };

  Session.prototype._objective = function () {
    var self=this;
    var interior=Core.mean(this._coordinates.train.map(function (z) { return self._fieldNode(z).second.add(2).pow(2); }));
    var boundary=Core.mean([-1,1].map(function (z) { return self._fieldNode(z).u.pow(2); }));
    return interior.add(boundary.mul(this.config.boundaryWeight));
  };

  Session.prototype._measure = function (split) {
    var self=this, coordinates=this._coordinates[split];
    var residualLoss=0, squaredError=0;
    coordinates.forEach(function (z) {
      var field=self._numericField(z);
      residualLoss+=field.residual*field.residual/coordinates.length;
      // 解析参考只用于核验；目标值从未进入 PINN 的训练目标。
      var error=field.u-(1-z*z);
      squaredError+=error*error/coordinates.length;
    });
    var left=this._numericField(-1).u, right=this._numericField(1).u;
    var boundaryLoss=(left*left+right*right)/2;
    return {
      step:this.stepCount, loss:residualLoss+this.config.boundaryWeight*boundaryLoss,
      rmse:Math.sqrt(squaredError), residualLoss:residualLoss, boundaryLoss:boundaryLoss,
      count:coordinates.length, parameterCount:this._parameters.length, finalized:this.finalized,
      metricLabel:'解析速度 RMSE', split:split,
      lossDefinition:'内部方程残差均方 + 边界权重 × 已知壁面误差均方'
    };
  };

  Session.prototype.metrics = function (split) {
    this._assertAlive();
    split=split || 'train';
    if (!own(this._coordinates,split)) throw new Error('未知 PINN 数据划分。');
    if (split === 'test') {
      if (!this.finalized) throw new Error('测试坐标仅可在冻结后的最终评估中使用。');
      return clone(this.testMetrics);
    }
    return this._measure(split);
  };

  Session.prototype.trainingContext = function () {
    this._assertAlive();
    var indices=Array.from({length:this._coordinates.train.length},function (_,index) { return index; });
    return {kind:'physics',optimizer:'Adam',next:{indices:indices.slice(),count:indices.length,boundaryCount:2},last:this.stepCount>0?{indices:indices.slice(),count:indices.length,boundaryCount:2,parameterStep:this.stepCount-1}:null};
  };

  Session.prototype.trainStep = function () {
    this._assertAlive();
    if (this.finalized) throw new Error('已冻结的 PINN 不能继续训练；请新建实验并保留测试暴露提示。');
    if (this.stepCount >= 10000) throw new Error('本 PINN 实验最多进行 10000 次更新。');
    this._parameters.forEach(function (p) { p.grad=0; });
    var objective=this._objective();
    if (!Number.isFinite(objective.data)) throw new Error('PINN 目标出现非有限值，参数未更新。');
    objective.backward();
    var gradients=this._parameters.map(function (p) { return p.grad; });
    if (!gradients.every(Number.isFinite)) throw new Error('PINN 梯度出现非有限值，参数未更新。');
    var norm=Math.hypot.apply(Math,gradients);
    var scale=norm>10 ? 10/norm : 1;
    var nextStep=this.stepCount+1, nextM=[], nextV=[], nextParameters=[];
    for (var i=0;i<this._parameters.length;i++) {
      var gradient=gradients[i]*scale;
      nextM[i]=0.9*this._m[i]+0.1*gradient;
      nextV[i]=0.999*this._v[i]+0.001*gradient*gradient;
      var update=(nextM[i]/(1-Math.pow(0.9,nextStep)))/(Math.sqrt(nextV[i]/(1-Math.pow(0.999,nextStep)))+1e-8);
      nextParameters[i]=this._parameters[i].data-this.config.learningRate*update;
    }
    if (!nextParameters.every(Number.isFinite)) throw new Error('PINN 参数更新无效，已保留上一步状态。');
    this._parameters.forEach(function (p,index) { p.data=nextParameters[index]; });
    this._m=nextM; this._v=nextV; this._lastGradients=gradients;
    this.stepCount=nextStep;
    return this.metrics();
  };

  Session.prototype.finalizeTest = function () {
    this._assertAlive();
    if (!this.finalized) {
      var result=this._measure('test');
      this.finalized=true;
      result.finalized=true;
      this.testMetrics=result;
      this.testExposure+=1;
    }
    return clone(this.testMetrics);
  };

  function readCoordinate(input) {
    if (!Array.isArray(input) || input.length!==1 || !isFiniteNumber(input[0]) || input[0]<-1 || input[0]>1) {
      throw new Error('PINN 输入必须为单坐标数组 [z]，且 -1 ≤ z ≤ 1。');
    }
    return input[0];
  }

  Session.prototype.predict = function (input) {
    this._assertAlive();
    var self=this;
    if (Array.isArray(input) && input.length && Array.isArray(input[0])) return input.map(function (x) { return self._numericField(readCoordinate(x)).u; });
    return this._numericField(readCoordinate(input)).u;
  };

  Session.prototype.observe = function (query, splitName) {
    this._assertAlive();
    // 公共调用使用 observe(index, split)，同时兼容带 sampleIndex 的命名查询。
    if (query === undefined || typeof query === 'number') query={sampleIndex:query===undefined ? 0 : query,split:splitName || 'train'};
    if (!query || typeof query!=='object' || Array.isArray(query)) throw new Error('PINN 观察参数必须是样本索引或命名查询。');
    var split=query.split || 'train';
    if (!own(this._coordinates,split) || (split==='test'&&!this.finalized)) throw new Error('此 PINN 观察划分当前不可用。');
    var index=query.sampleIndex===undefined ? 0 : query.sampleIndex;
    if (!Number.isInteger(index) || index<0 || index>=this._coordinates[split].length) throw new Error('PINN 样本索引越界。');
    var z=this._coordinates[split][index], field=this._numericField(z), self=this;
    var nodes=[{id:'input',label:'坐标 z',layer:0,value:z}];
    var edges=[];
    field.hidden.forEach(function (value,i) {
      nodes.push({id:'h'+i,label:'Tanh '+(i+1),layer:1,value:value});
      edges.push({source:'input',target:'h'+i,weight:self._parameters[i*3].data,kind:'parameter',label:'输入权重'});
      edges.push({source:'h'+i,target:'output',weight:self._parameters[i*3+2].data,kind:'parameter',label:'读出权重'});
    });
    nodes.push({id:'output',label:'速度 u',layer:2,value:field.u});
    var profile=this._coordinates[split].map(function (coordinate) {
      var measured=self._numericField(coordinate);
      return {x:coordinate,prediction:measured.u,reference:1-coordinate*coordinate,residual:measured.residual};
    });
    return {
      graph:{nodes:nodes,edges:edges,layerLabels:{0:'坐标 z',1:'Tanh 隐藏层',2:'速度 u'},axisNote:'图展示 MLP 骨干；物理约束来自内部方程残差与已知壁面条件，不是额外一种网络层。',edgeValueLabel:'连接权重（当前参数）'},
      sample:{input:[z],target:1-z*z,prediction:field.u},
      tensors:[
        {label:'速度与坐标导数',shape:[4],values:[field.u,field.first,field.second,field.residual],axes:['u / du/dz / d²u/dz² / 方程残差'],valueLabels:['速度 u','坐标一阶导 du/dz','坐标二阶导 d²u/dz²','方程残差 r'],scope:split+' 中选定坐标'},
        {label:'速度剖面：预测与解析参考',shape:[profile.length,2],values:profile.flatMap(function (point) { return [point.prediction,point.reference]; }),axes:['内部坐标','预测 / 解析参考'],scope:split+' 独立坐标；解析值仅用于核验'},
        {label:'内部方程残差',shape:[profile.length],values:profile.map(function (point) { return point.residual; }),axes:['内部坐标'],scope:split+'：u″+2'},
        {label:'已知壁面速度',shape:[2],values:[this._numericField(-1).u,this._numericField(1).u],axes:['左壁 / 右壁'],valueLabels:['左壁速度 u(-1)','右壁速度 u(1)'],scope:'训练所用已知边界；不作为独立测试样本'},
        {label:'参数梯度',shape:[this._lastGradients ? this._lastGradients.length : 0],values:this._lastGradients ? this._lastGradients.slice() : [],axes:['网络参数'],scope:'上次参数更新前的全训练配点与边界联合目标；未更新时为空'}
      ],
      curves:[
        {label:'预测速度',points:profile.map(function (point) { return {x:point.x,y:point.prediction}; })},
        {label:'解析参考',points:profile.map(function (point) { return {x:point.x,y:point.reference}; })}
      ],
      notes:['固定无量纲方程 u″+2=0，边界 u(±1)=0。','网络结构为单隐藏层 Tanh MLP；PINN 指物理约束训练方式。','坐标二阶导使用该网络的精确解析表达式，不使用差分近似或参考解代替。']
    };
  };

  Session.prototype.describe = function () {
    this._assertAlive();
    return {
      id:'pinn',name:'PINN · 平行板流动',version:VERSION,architecture:'MLP',strategy:'物理约束训练',
      config:clone(this.config),parameterCount:this._parameters.length,splitInfo:clone(this.splitInfo),
      input:{shape:[1],axes:['无量纲坐标 z'],range:[-1,1]},output:{shape:[1],axes:['无量纲速度 u']},
      optimizer:'Adam（全训练配点，一次调用一次更新；全局梯度范数上限 10）',
      capabilities:{training:true,singleStep:true,checkpoint:true,gradients:true,view2d:true,view3d:true,tensors:true,cloudArchive:false,physicsResidual:true,profile:true}
    };
  };

  Session.prototype.checkpoint = function () {
    this._assertAlive();
    return {
      format:FORMAT,version:VERSION,modelId:'pinn',protocolVersion:'1.0.0',
      dataVersion:DATA_VERSION,splitVersion:SPLIT_VERSION,config:clone(this.config),
      parameters:this._parameters.map(function (p) { return p.data; }),step:this.stepCount,
      optimizer:{type:'adam',step:this.stepCount,m:this._m.slice(),v:this._v.slice(),clipNorm:10},
      lastGradients:this._lastGradients ? this._lastGradients.slice() : null,
      finalized:this.finalized,testMetrics:this.testMetrics ? clone(this.testMetrics) : null,testExposure:this.testExposure
    };
  };

  Session.prototype.restore = function (snapshot) {
    this._assertAlive();
    if (!snapshot || typeof snapshot!=='object' || snapshot.format!==FORMAT || snapshot.version!==VERSION || snapshot.modelId!=='pinn' || snapshot.protocolVersion!=='1.0.0' || snapshot.dataVersion!==DATA_VERSION || snapshot.splitVersion!==SPLIT_VERSION) throw new Error('PINN 检查点格式或版本不受支持。');
    var config=normalizeConfig(snapshot.config);
    if (JSON.stringify(config)!==JSON.stringify(this.config)) throw new Error('PINN 检查点配置与当前会话不匹配，请用原配置创建会话。');
    var count=this._parameters.length;
    var vector=function (value,nonnegative) {
      return Array.isArray(value)&&value.length===count&&value.every(function (number) { return isFiniteNumber(number)&&Math.abs(number)<1e12&&(!nonnegative||number>=0); });
    };
    var optimizer=snapshot.optimizer;
    if (!vector(snapshot.parameters,false) || !Number.isInteger(snapshot.step) || snapshot.step<0 || snapshot.step>10000 || !optimizer || optimizer.type!=='adam' || optimizer.step!==snapshot.step || optimizer.clipNorm!==10 || !vector(optimizer.m,false) || !vector(optimizer.v,true)) throw new Error('PINN 参数或优化器状态无效。');
    if (snapshot.lastGradients!==null&&!vector(snapshot.lastGradients,false)) throw new Error('PINN 检查点梯度无效。');
    if ((snapshot.step===0)!==(snapshot.lastGradients===null)) throw new Error('PINN 步数与梯度记录不一致。');
    if (typeof snapshot.finalized!=='boolean' || !Number.isInteger(snapshot.testExposure) || snapshot.testExposure<0 || snapshot.testExposure>1000000) throw new Error('PINN 终评状态无效。');
    if (this.finalized&&!snapshot.finalized) throw new Error('不能用旧检查点解除当前 PINN 实验的终评冻结。');
    if (snapshot.finalized) {
      var metric=snapshot.testMetrics;
      if (!metric || metric.finalized!==true || metric.step!==snapshot.step || metric.count!==23 || metric.parameterCount!==count || metric.split!=='test' || snapshot.testExposure<1 || !['loss','rmse','residualLoss','boundaryLoss'].every(function (key) { return isFiniteNumber(metric[key])&&metric[key]>=0; })) throw new Error('PINN 测试缓存无效。');
    } else if (snapshot.testMetrics!==null) throw new Error('未冻结 PINN 不得携带测试缓存。');
    // 所有检查通过后再整体替换，失败不会部分覆盖原实验。
    var parameters=snapshot.parameters.slice(), m=optimizer.m.slice(), v=optimizer.v.slice();
    var lastGradients=snapshot.lastGradients ? snapshot.lastGradients.slice() : null;
    var testMetrics=snapshot.testMetrics ? clone(snapshot.testMetrics) : null;
    this._parameters.forEach(function (p,i) { p.data=parameters[i]; p.grad=0; });
    this._m=m;this._v=v;this._lastGradients=lastGradients;this.stepCount=snapshot.step;
    this.finalized=snapshot.finalized;this.testMetrics=testMetrics;this.testExposure=Math.max(this.testExposure,snapshot.testExposure);
    return this;
  };

  Session.prototype.dispose = function () { this._disposed=true; };
  return {id:'pinn',version:VERSION,defaultConfig:clone(DEFAULTS),create:function (config) { return new Session(config); }};
});
