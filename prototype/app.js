(function () {
  'use strict';
  if (!window.Vue || !window.NeuroEngine) { document.getElementById('load-error').hidden = false; return; }
  // 计算引擎保留在闭包中，避免 Vue 把整组权重变成响应式对象；界面通过 refresh 同步观测值。
  let engine = NeuroEngine.create({ hidden:[4,3], activation:'tanh', learningRate:0.08, dataset:'circle', seed:42, loss:'bce' });
  // 开发时只记录训练与验证指标；测试指标必须等到冻结模型后再计算。
  const observation = () => ({...engine.metrics(),validation:engine.metrics('validation')});
  const initialHistory = [observation()];
  // 首屏示例真实训练 600 步，并非预制曲线；重置时仍从种子对应的初始参数开始。
  for (let i=0;i<600;i++) { const m=engine.step(); if(m.step%4===0) initialHistory.push(observation()); }
  // 图谱卡片仅解释连接结构；这里生成的示意图不代表 CNN、RNN 或 Transformer 已实现训练。
  const diagram = (body) => '<svg viewBox="0 0 330 130" xmlns="http://www.w3.org/2000/svg" fill="none" aria-hidden="true">'+body+'</svg>';
  const circle = (x,y,r=9,fill='#f0eafb') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="#b7a3dd" stroke-width="1.4"/>`;
  const networkDiagram = () => {
    const ls=[[36,65,94],[20,50,80,110],[35,65,95],[65]],xs=[35,120,210,295]; let b='';
    for(let l=0;l<ls.length-1;l++) for(const y of ls[l]) for(const yn of ls[l+1]) b+=`<path d="M${xs[l]} ${y}L${xs[l+1]} ${yn}" stroke="#cfc4e6" stroke-width="1"/>`;
    ls.forEach((ys,l)=>ys.forEach(y=>b+=circle(xs[l],y,9,l===0?'#e9f4f2':'#f0eafb'))); return diagram(b);
  };
  const cnnDiagram=()=>{let b='';for(let g=0;g<3;g++){const x=35+g*87;for(let k=2;k>=0;k--)b+=`<rect x="${x+k*7}" y="${30-k*7+g*9}" width="${58-g*12}" height="${72-g*14}" rx="3" fill="${g===1?'#e6f3f1':'#f0eafb'}" stroke="#b7a3dd"/>`;if(g<2)b+=`<path d="M${x+76} 65h12" stroke="#beb3d1"/>`;}b+=circle(300,65,12);return diagram(b);};
  const rnnDiagram=()=>diagram([60,165,270].map((x,i)=>`<rect x="${x-24}" y="38" width="48" height="48" rx="10" fill="#f0eafb" stroke="#b7a3dd"/><text x="${x}" y="68" text-anchor="middle" fill="#9984b5" font-size="16" font-family="Georgia">h${i+1}</text><path d="M${x} 111V87M${x} 38V15" stroke="#b8aacd"/>${i<2?`<path d="M${x+24} 62h57m-5-4 5 4-5 4" stroke="#b7a3dd"/>`:''}`).join(''));
  const attentionDiagram=()=>{let b='';for(let i=0;i<5;i++)for(let j=0;j<5;j++)b+=`<rect x="${111+j*18}" y="${20+i*18}" width="15" height="15" rx="2" fill="#9980ca" opacity="${.15+((i*7+j*3)%11)/14}"/>`;b+='<text x="65" y="71" fill="#b19cc8" font-family="Georgia" font-size="23">Q</text><text x="225" y="71" fill="#8eb7b2" font-family="Georgia" font-size="23">K</text><path d="M83 65h20M204 65h15" stroke="#c1b5d2"/>';return diagram(b);};
  const datasetIcons={circle:[],xor:[],spiral:[]};
  const readFontScale=()=>{try{const saved=localStorage.getItem('jianwei-font-scale-v1');const value=Number(saved);return saved!==null&&Number.isFinite(value)&&value>=90&&value<=150?Math.round(value/5)*5:100;}catch{return 100;}};
  let t=0; for(let i=0;i<27;i++){t=i*2.4;datasetIcons.circle.push([27+Math.cos(t)*(i%2?15:6),20+Math.sin(t)*(i%2?14:6),i%2===0]);datasetIcons.xor.push([8+(i%6)*7.5,6+Math.floor(i/6)*7,(i%6<3)!==(Math.floor(i/6)<2)]);datasetIcons.spiral.push([27+Math.cos(i*.48)*(i*.58),20+Math.sin(i*.48)*(i*.48),i%2]);}
  window.neuroApp = new Vue({
    el:'#app',
    mixins:window.CloudUiMixin?[window.CloudUiMixin]:[],
    data:{
      fontScale:readFontScale(),fontPanelOpen:false,
      view:location.hash==='#models'?'models':'lab',modelsOpened:location.hash==='#models',nav:[{key:'lab',label:'实验工作台',icon:'grid'},{key:'models',label:'多模型工作台',icon:'network'},{key:'cases',label:'案例库',icon:'book'},{key:'compare',label:'对照实验',icon:'compare'},{key:'library',label:'网络图谱',icon:'network'},{key:'functions',label:'函数实验',icon:'function'},{key:'backprop',label:'反向传播',icon:'back'},{key:'cfd',label:'CFD 代理模型',icon:'flow'}],
      config:{hidden:[4,3],activation:'tanh',learningRate:0.08,dataset:'circle',seed:42,loss:'bce'},
      validation:engine.metrics('validation'),splitInfo:engine.splitInfo,finalized:false,testMetrics:null,testExposure:0,plotCondition:0,comparisonPreset:null,
      datasets:[{key:'circle',label:'环形',points:datasetIcons.circle},{key:'xor',label:'异或',points:datasetIcons.xor},{key:'spiral',label:'螺旋',points:datasetIcons.spiral}],
      metrics:engine.metrics(),trace:engine.trace(0),history:initialHistory,sampleIndex:0,selected:{layer:1,node:1},revision:0,running:false,exampleLoaded:true,toast:'',modal:'',savedExperiments:[],selectedModel:null,
      functionTab:'activation',activationChoice:'tanh',lossChoice:'mse',functionInput:.8,traceStage:0,batchGradient:0,
      traceSteps:[{title:'前向计算',subtitle:'输入如何变成预测',detail:'每个神经元先计算加权输入，再经过激活函数。分类使用 Sigmoid 输出概率；回归使用线性输出连续值。'},{title:'计算损失',subtitle:'预测离目标有多远',detail:'分类计算稳定形式的二元交叉熵；回归计算 MSE 或 MAE。显示当前训练样本实际使用的损失。'},{title:'反向求导',subtitle:'沿计算路径传递梯度',detail:'从输出端开始，用链式法则计算每一层的梯度。此处 δ 是当前样本损失对神经元加权输入 z 的导数。'},{title:'参数更新',subtitle:'用平均梯度执行 SGD',detail:'仅对训练样本梯度取平均，SGD 从参数中减去学习率乘以平均梯度。验证集与测试集均不参与。下面先预览，点击按钮才更新。'}],
      models:[{key:'mlp',abbr:'MLP',name:'全连接神经网络',description:'每一层的神经元与下一层相连。从简单的非线性分类开始，观察网络如何学习一条决策边界。',tags:['表格数据','分类与回归','入门首选'],diagram:networkDiagram()},
      {key:'cnn',abbr:'CNN',name:'卷积神经网络',description:'共享的卷积核在输入上滑动，提取局部特征。多层组合逐渐形成更抽象的表示。',tags:['图像','局部连接','权重共享'],diagram:cnnDiagram(),pipeline:['输入图像','卷积与激活','池化','预测'],explanation:'卷积保留局部空间关系，同一个卷积核在不同位置复用参数。池化是常见组成部分，部分现代网络也使用步幅卷积进行降采样。'},
      {key:'rnn',abbr:'RNN',name:'循环神经网络',description:'隐藏状态随序列逐步更新，让当前计算能够使用之前的信息。把同一个单元沿时间展开。',tags:['序列','时间展开','隐藏状态'],diagram:rnnDiagram(),pipeline:['输入 xₜ','上一步状态 hₜ₋₁','新状态 hₜ','输出'],explanation:'不同时间步共享同一组参数。展开图表现的是一个循环单元的重复使用。LSTM、GRU 是为缓解长序列建模困难而设计的常见变体。'},
      {key:'transformer',abbr:'Transformer',name:'Transformer',description:'通过注意力计算不同位置之间的关联，再结合前馈网络与位置相关信息处理序列。',tags:['注意力','序列建模','并行计算'],diagram:attentionDiagram(),pipeline:['输入表示','Q、K、V','注意力加权','前馈与残差'],explanation:'缩放点积注意力为 softmax(QKᵀ/√dₖ)V。完整 Transformer 还包含多头注意力、残差连接、归一化和前馈层；单张注意力热力图并不代表完整模型。'}]
    },
    computed:{
      currentNav(){return this.nav.find(n=>n.key===this.view)||this.nav[0];},
      pageTitle(){return {models:'同一工作台，观察不同模型',lab:'看见神经网络如何学习',cases:'从一个问题，开始一次探索',compare:'只改变一个条件，观察差异',cfd:'从流动数据，到神经网络代理模型',library:'神经网络，不止一种结构',functions:'一个函数，怎样改变计算',backprop:'沿着梯度，回看每一步'}[this.view];},
      pageSubtitle(){if(this.view==='models')return '选择模型、运行真实小案例；二维与三维共享参数，切换模型自动保存并恢复检查点。';return {lab:this.exampleLoaded?'已载入训练集上真实计算 600 步的示例；验证集独立观察，测试集尚未评估。':'训练集更新参数，验证集观察表现，测试集留作冻结模型后的最终评估。',cases:'每个案例都包含问题、操作路径、观测指标与适用边界。',compare:'同步训练，固定数据、划分、初始参数和步数；使用共同的验证指标。',cfd:'用简化数值求解生成数据，按流动工况划分，再训练小型 MLP。',library:'了解不同网络的连接方式、适用任务与当前可探索的内容。',functions:'拖动输入值，观察函数形状、局部导数和误差惩罚。',backprop:'从一个训练样本出发，检查前向计算、损失、梯度与参数更新。'}[this.view];},
      isRegression(){return ['regression','outliers','cfd'].includes(this.config.dataset);},
      lossLabel(){return this.config.loss.toUpperCase();},
      outputLabel(){return this.isRegression?'Linear':'Sigmoid';},
      trainCount(){return this.splitInfo.train;},
      cfdConditions(){if(this.config.dataset!=='cfd')return [];this.revision;const points=engine.splits.train.concat(engine.splits.validation,this.finalized?engine.splits.test:[]);return [...new Set(points.map(s=>s.x[1]))].sort((a,b)=>a-b);},
      activationName(){return {tanh:'Tanh',relu:'ReLU',sigmoid:'Sigmoid'}[this.config.activation];},
      datasetDescription(){return {circle:'区分圆心与外环，学习弯曲的分类边界。',xor:'线性边界无法分开异或数据，试试隐藏层。',spiral:'两条交错螺旋，挑战网络的非线性表达。',regression:'含少量噪声的正弦函数，输出为连续值；第二输入固定为 0。',outliers:'160 个合成点中 8 个目标值加入 ±1.6 扰动，再划分数据。',cfd:'平行板层流数值速度剖面；按压力梯度工况分组，第二输入表示工况。'}[this.config.dataset];},
      parameterCount(){const ls=[2,...this.config.hidden,1];return ls.slice(1).reduce((s,n,i)=>s+n*(ls[i]+1),0);},
      networkPositions(){return [2,...this.config.hidden,1].map((n,l,arr)=>Array.from({length:n},(_,j)=>({x:70+l*510/(arr.length-1),y:170+(j-(n-1)/2)*Math.min(54,172/Math.max(1,n-1))})));},
      edges(){this.revision;const out=[];engine.weights.forEach((mat,l)=>mat.forEach((row,j)=>row.forEach((w,i)=>out.push({x1:this.networkPositions[l][i].x,y1:this.networkPositions[l][i].y,x2:this.networkPositions[l+1][j].x,y2:this.networkPositions[l+1][j].y,weight:w,highlight:this.selected.layer===l+1&&this.selected.node===j}))));return out;},
      selectedActivation(){return this.trace.activations[this.selected.layer]?.[this.selected.node]||0;},
      selectedZ(){return this.selected.layer>0?this.trace.zs[this.selected.layer-1][this.selected.node]:0;},
      selectedBias(){this.revision;return this.selected.layer>0?engine.biases[this.selected.layer-1][this.selected.node]:0;},
      lossMax(){return Math.max(.1,...this.history.flatMap(m=>[m.loss,m.validation.loss]))*1.15;},
      validationPath(){const maxStep=Math.max(1,this.metrics.step);return this.history.map((m,i)=>(i?'L':'M')+(30+218*m.step/maxStep).toFixed(2)+' '+(88-76*m.validation.loss/this.lossMax).toFixed(2)).join(' ');},
      lossPath(){if(!this.history.length)return '';const maxStep=Math.max(1,this.metrics.step);return this.history.map((m,i)=>(i?'L':'M')+(30+218*m.step/maxStep).toFixed(2)+' '+(88-76*m.loss/this.lossMax).toFixed(2)).join(' ');},
      lossAreaPath(){return this.lossPath?this.lossPath+' L'+(30+218*(this.history[this.history.length-1].step/Math.max(1,this.metrics.step))).toFixed(2)+' 88 L30 88 Z':'';},
      lossChange(){const start=this.history[0]?.loss||1;return 100*(this.metrics.loss-start)/start;},
      chosenFunction(){return this.functionTab==='activation'?this.activationChoice:this.lossChoice;},
      functionChoices(){return this.functionTab==='activation'?[{key:'tanh',label:'Tanh'},{key:'relu',label:'ReLU'},{key:'sigmoid',label:'Sigmoid'}]:[{key:'mse',label:'MSE 平方误差'},{key:'mae',label:'MAE 绝对误差'}];},
      functionLabel(){return {tanh:'Tanh',relu:'ReLU',sigmoid:'Sigmoid',mse:'均方误差 MSE',mae:'平均绝对误差 MAE'}[this.chosenFunction];},
      functionFormula(){return {tanh:'f(x) = tanh(x)',relu:'f(x) = max(0, x)',sigmoid:'f(x) = 1 / (1 + e⁻ˣ)',mse:'L(e) = e²',mae:'L(e) = |e|'}[this.chosenFunction];},
      functionDescription(){return {tanh:'将输入压缩到 −1 与 1 之间。输入绝对值很大时趋于饱和，局部导数接近 0。',relu:'正半轴保留输入，负半轴输出 0。在 0 处不可导，本原型采用导数为 0 的约定。',sigmoid:'将实数映射到 0 与 1 之间。两端容易饱和；二分类输出常使用它表示概率。',mse:'单样本时为误差的平方，大误差会受到更大的惩罚；多个样本时再取平均。',mae:'单样本时为误差的绝对值，对较大误差的惩罚按线性增长。在 0 处不可导。'}[this.chosenFunction];},
      functionValue(){return this.scalarFunction(Number(this.functionInput),false);},
      functionDerivative(){return this.scalarFunction(Number(this.functionInput),true);},
      functionPoint(){const range=this.functionTab==='activation'?4:2;return {x:45+(Number(this.functionInput)+range)/(2*range)*610,y:this.functionY(this.functionValue)};},
      functionTicks(){const values=this.functionTab==='loss'||this.activationChoice==='relu'?[0,1,2,3,4]:this.activationChoice==='sigmoid'?[0,.5,1]:[-1,0,1];return values.map(value=>({value,y:this.functionY(value)}));},
      traceEquationTitle(){return ['当前选中神经元的前向计算',this.lossLabel+'（当前训练样本）','当前样本的局部梯度','第一个输入权重的批次更新预览'][this.traceStage];},
      traceEquation(){const l=Math.max(1,this.selected.layer),j=this.selected.layer?this.selected.node:0;this.revision;if(this.traceStage===0){const a=this.trace.activations[l][j],z=this.trace.zs[l-1][j];return 'z = '+engine.weights[l-1][j].map((w,i)=>this.fmt(w,3)+' × '+this.fmt(this.trace.activations[l-1][i],3)).join(' + ')+' + ('+this.fmt(engine.biases[l-1][j],3)+') = '+this.fmt(z,4)+'； a = '+this.fmt(a,4);}if(this.traceStage===1){const f={bce:'−[y ln(p)+(1−y) ln(1−p)]',mse:'(ŷ−y)²',mae:'|ŷ−y|'}[this.config.loss];return 'L = '+f+' = '+this.fmt(this.trace.loss,6);}if(this.traceStage===2)return 'δ = ∂L/∂z = '+this.fmt(this.trace.deltas[l-1][j],6)+'； ∂L/∂w₁ = δ × a₁ = '+this.fmt(this.trace.gradWeights[l-1][j][0],6);const w=engine.weights[l-1][j][0];return 'w新 = '+this.fmt(w,5)+' − '+this.fmt(this.config.learningRate,2)+' × ('+this.fmt(this.batchGradient,6)+') = '+this.fmt(w-this.config.learningRate*this.batchGradient,5);},
      traceExplanation(){return ['点击上方数值切换神经元。输入层无可训练参数，选中输入时显示第一隐藏层的计算。','显示一个训练样本的损失；工作台分别显示训练集与验证集平均损失。',this.isRegression?'线性输出：MSE 的输出梯度为 2(ŷ−y)；MAE 为 sign(ŷ−y)，在 0 处取 0。':'δ 为损失对 z 的导数。隐藏层使用链式法则；Sigmoid + BCE 输出层可化简为 p−y。','该平均梯度仅汇总 '+this.trainCount+' 个训练样本。验证集与测试集不参与更新。'][this.traceStage];},
      modalTitle(){return {guide:'探索指南',about:'关于 YUNeuro',saved:'本地实验',cloud:'云端实验',model:this.selectedModel?.name||'网络结构'}[this.modal]||'';}
    },
    watch:{
      functionTab(){this.functionInput=.8;},
      // 弹窗打开后接管焦点，关闭后返回原触发控件，配合下方的 Tab 循环支持键盘访问。
      modal(value,old){if(value&&!old)this._returnFocus=document.activeElement;document.body.style.overflow=value?'hidden':'';if(value)this.$nextTick(()=>this.$refs.dialog?.focus());else this._returnFocus?.focus();},
      traceStage(){this.updateBatchGradient();}
    },
    created(){this.applyFontScale();},
    mounted(){
      this.initializeCloud?.();
      this.testExposure=this.readTestExposure();
      this.$nextTick(()=>this.drawDecision());
      this._resize=()=>{this.drawDecision();this.positionFontPanel();};window.addEventListener('resize',this._resize);
      this._fontOutside=(event)=>{if(this.fontPanelOpen&&!this.$refs.fontSettings?.contains(event.target))this.fontPanelOpen=false;};
      this._fontEscape=(event)=>{if(event.key==='Escape'&&this.fontPanelOpen){event.stopPropagation();this.closeFontPanel();}};
      document.addEventListener('pointerdown',this._fontOutside);document.addEventListener('keydown',this._fontEscape);
      // Tab 和 Shift+Tab 在弹窗内首尾循环；Escape 与关闭按钮执行相同的退出流程。
      this._keydown=(e)=>{if(!this.modal)return;if(e.key==='Escape'){this.closeModal();return;}if(e.key==='Tab'){const nodes=[...this.$refs.dialog.querySelectorAll('button:not(:disabled),a[href],input,select,[tabindex="0"]')];if(!nodes.length){e.preventDefault();return;}const first=nodes[0],last=nodes[nodes.length-1];if(e.shiftKey&&(document.activeElement===first||document.activeElement===this.$refs.dialog)){last.focus();e.preventDefault();}else if(!e.shiftKey&&(document.activeElement===last||document.activeElement===this.$refs.dialog)){first.focus();e.preventDefault();}}};document.addEventListener('keydown',this._keydown);
    },
    beforeDestroy(){this.pause();window.removeEventListener('resize',this._resize);document.removeEventListener('keydown',this._keydown);document.removeEventListener('pointerdown',this._fontOutside);document.removeEventListener('keydown',this._fontEscape);},
    methods:{
      applyFontScale(){const root=document.documentElement;root.style.setProperty('--ui-font-scale',String(this.fontScale/100));root.dataset.fontScale=String(this.fontScale);root.classList.toggle('large-type',this.fontScale>100);},
      setFontScale(value){const numeric=Number(value);if(!Number.isFinite(numeric))return;this.fontScale=Math.max(90,Math.min(150,Math.round(numeric/5)*5));this.applyFontScale();this.positionFontPanel();try{localStorage.setItem('jianwei-font-scale-v1',String(this.fontScale));}catch{}},
      adjustFontScale(change){this.setFontScale(this.fontScale+change);},
      resetFontScale(){this.setFontScale(100);},
      toggleFontPanel(){this.fontPanelOpen=!this.fontPanelOpen;if(this.fontPanelOpen){this.positionFontPanel();this.$nextTick(()=>this.$refs.fontRange?.focus());}},
      positionFontPanel(){if(this.fontPanelOpen)this.$nextTick(()=>{const trigger=this.$refs.fontTrigger,panel=document.getElementById('font-size-panel');if(trigger&&panel)panel.style.setProperty('--font-panel-top',(trigger.getBoundingClientRect().bottom+10)+'px');});},
      closeFontPanel(){this.fontPanelOpen=false;this.$refs.fontTrigger?.focus();},
      onFontFocusOut(event){if(!event.currentTarget.contains(event.relatedTarget))this.fontPanelOpen=false;},
      fmt(value,digits=3){return Number.isFinite(Number(value))?Number(value).toFixed(digits):'—';},
      notify(message){clearTimeout(this._toastTimer);this.toast=message;this._toastTimer=setTimeout(()=>this.toast='',3500);},
      setView(view){this.pause();if(this.view==='models'&&view!=='models'&&this.$refs.modelWorkbench){this.$refs.modelWorkbench.pause();this.$refs.modelWorkbench.saveCurrent().catch(e=>this.notify(e.message));}if(view==='models')this.modelsOpened=true;this.view=view;window.history.replaceState(null,'',location.pathname+location.search+(view==='models'?'#models':''));if(view==='backprop')this.updateBatchGradient();if(view==='lab'){this.testExposure=this.readTestExposure();this.$nextTick(()=>this.drawDecision());}},
      layerName(l){return l===0?'输入层':l===this.config.hidden.length+1?'输出层':'隐藏层 '+l;},
      nodeRadius(l){return Math.min(20,82/Math.max(1,this.networkPositions[l].length-1));},
      nodeValue(l,j){return this.trace.activations[l]?.[j]||0;},
      nodeFill(l,j){if(l===0)return '#f4f6fb';const a=Math.min(1,Math.abs(this.nodeValue(l,j)));const c=[246-52*a,243-62*a,253-24*a];return 'rgb('+c.map(Math.round).join(',')+')';},
      selectNode(l,j){this.selected={layer:l,node:j};if(this.view==='backprop')this.updateBatchGradient();},
      refresh(record=true){this.metrics=engine.metrics();this.validation=engine.metrics('validation');this.trace=engine.trace(this.sampleIndex);this.splitInfo=engine.splitInfo;this.finalized=engine.finalized;this.testMetrics=engine.testMetrics;this.revision++;if(record){const m=observation();if(this.history[this.history.length-1]?.step===m.step)this.history.splice(this.history.length-1,1,m);else this.history.push(m);if(this.history.length>2000)this.history.splice(1,1);}if(!Number.isFinite(this.metrics.loss)){this.pause();this.notify('出现数值异常，请重置实验或降低学习率。');}this.$nextTick(()=>this.drawDecision());},
      pause(){this.running=false;clearTimeout(this._trainingTimer);},
      // 每轮最多训练 8 步，再把控制权交回事件循环，使暂停、配置和页面绘制有机会响应。
      // 到达 10,000 步或发生数值异常时停止调度；冻结模型不能继续训练。
      toggleTraining(){if(this.running){this.pause();return;}if(engine.finalized){this.notify('模型已冻结；修改配置或重置将建立新实验。');return;}if(engine.stepCount>=10000){this.notify('已达到 10,000 步上限，请重置后探索。');return;}this.running=true;const tick=()=>{if(!this.running)return;try{for(let i=0;i<8&&engine.stepCount<10000;i++)engine.step();this.refresh();if(engine.stepCount>=10000){this.pause();return;}this._trainingTimer=setTimeout(tick,90);}catch(e){this.pause();this.notify('训练失败：'+e.message);}};tick();},
      singleStep(){this.pause();if(engine.finalized){this.notify('最终评估后模型已冻结，不能继续更新。');return false;}if(engine.stepCount>=10000){this.notify('已达到步数上限，请重置实验。');return false;}engine.step();this.refresh();return true;},
      resetExperiment(){this.pause();this.exampleLoaded=false;try{this.config.seed=Math.max(1,Math.min(999999,Math.trunc(Number(this.config.seed)||42)));engine=NeuroEngine.create({...this.config,hidden:this.config.hidden.slice()});this.selected={layer:1,node:Math.min(this.selected.node,this.config.hidden[0]-1)};this.sampleIndex=0;this.plotCondition=0;this.history=[observation()];this.testExposure=this.readTestExposure();this.refresh(false);if(this.view==='backprop')this.updateBatchGradient();}catch(e){this.notify('配置无效：'+e.message);}},
      changeDataset(key){if(this.config.dataset===key)return;this.config.dataset=key;this.config.loss=['regression','outliers','cfd'].includes(key)?'mse':'bce';this.resetExperiment();},
      changeWidth(i,delta){const n=this.config.hidden[i]+delta;if(n<2||n>8)return;this.$set(this.config.hidden,i,n);this.resetExperiment();},
      addLayer(){if(this.config.hidden.length<3){this.config.hidden.push(3);this.resetExperiment();}},
      removeLayer(i){if(this.config.hidden.length>1){this.config.hidden.splice(i,1);this.resetExperiment();}},
      updateLearningRate(){this.resetExperiment();this.notify('学习率已改变，使用相同初始参数重新开始。单变量对比请进入对照实验。');},
      nextSample(){this.sampleIndex=(this.sampleIndex+1)%engine.data.length;this.trace=engine.trace(this.sampleIndex);this.$nextTick(()=>this.drawDecision());},
      drawDecision(){const canvas=this.$refs.decisionCanvas;if(!canvas||this.view!=='lab')return;const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);this._plotPoints=[];if(this.isRegression){this.drawRegression(ctx,w,h);return;}const n=48;for(let y=0;y<n;y++)for(let x=0;x<n;x++){const p=Math.max(0,Math.min(1,engine.predict([(x+.5)/n*2.2-1.1,1.1-(y+.5)/n*2.2])));const low=[226,245,242],high=[230,221,247];ctx.fillStyle='rgb('+low.map((v,k)=>Math.round(v+(high[k]-v)*p)).join(',')+')';ctx.fillRect(x*w/n,y*h/n,w/n+1,h/n+1);}ctx.strokeStyle='#ffffff88';for(let i=1;i<4;i++){ctx.beginPath();ctx.moveTo(i*w/4,0);ctx.lineTo(i*w/4,h);ctx.moveTo(0,i*h/4);ctx.lineTo(w,i*h/4);ctx.stroke();}['train','validation'].concat(this.finalized?['test']:[]).forEach(split=>engine.splits[split].forEach((d,i)=>{const x=(d.x[0]+1.1)/2.2*w,y=(1.1-d.x[1])/2.2*h;this.plotPoint(ctx,x,y,d,split,i);}));},
      plotPoint(ctx,x,y,d,split,i){const selected=split==='train'&&i===this.sampleIndex;ctx.beginPath();ctx.arc(x,y,selected?4:2.6,0,Math.PI*2);const color=this.isRegression?'#6957d9':d.y?'#8c70cb':'#208b89';ctx.fillStyle=split==='train'?color:'#fff';ctx.fill();ctx.strokeStyle=selected?'#26334a':split==='test'?'#d18444':color;ctx.lineWidth=selected?1.7:1;ctx.stroke();if(split==='train')this._plotPoints.push({x,y,index:i});},
      drawRegression(ctx,w,h){const cfd=this.config.dataset==='cfd',q=this.cfdConditions[this.plotCondition]??0;const sets=['train','validation'].concat(this.finalized?['test']:[]);let all=[];sets.forEach(split=>engine.splits[split].forEach((d,i)=>{if(!cfd||Math.abs(d.x[1]-q)<1e-8)all.push({d,i,split});}));const preds=Array.from({length:101},(_,i)=>({x:-1+i/50,y:engine.predict([-1+i/50,cfd?q:0])}));const vals=all.map(p=>p.d.y).concat(preds.map(p=>p.y));const min=Math.min(-.1,...vals),max=Math.max(.1,...vals),span=Math.max(.1,max-min);const px=x=>15+(x+1)/2*(w-30),py=y=>h-20-(y-min)/span*(h-35);ctx.fillStyle='#faf9fd';ctx.fillRect(0,0,w,h);ctx.strokeStyle='#e8ebf2';for(let i=0;i<5;i++){ctx.beginPath();ctx.moveTo(15,15+i*(h-35)/4);ctx.lineTo(w-15,15+i*(h-35)/4);ctx.stroke();}ctx.fillStyle='#7a8192';ctx.font='9px sans-serif';ctx.fillText(max.toFixed(1),2,12);ctx.fillText(min.toFixed(1),2,h-8);ctx.beginPath();preds.forEach((p,i)=>{if(i===0)ctx.moveTo(px(p.x),py(p.y));else ctx.lineTo(px(p.x),py(p.y));});ctx.strokeStyle='#208b89';ctx.lineWidth=2;ctx.stroke();all.forEach(p=>this.plotPoint(ctx,px(p.d.x[0]),py(p.d.y),p.d,p.split,p.i));},
      pickSample(e){const rect=e.currentTarget.getBoundingClientRect(),x=(e.clientX-rect.left)/rect.width*e.currentTarget.width,y=(e.clientY-rect.top)/rect.height*e.currentTarget.height;let closest=this.sampleIndex,dist=Infinity;(this._plotPoints||[]).forEach(p=>{const d=(p.x-x)**2+(p.y-y)**2;if(d<dist){dist=d;closest=p.index;}});this.sampleIndex=closest;this.trace=engine.trace(closest);this.drawDecision();},
      activationPath(name,w,h){return Array.from({length:81},(_,i)=>{const x=-4+i/10,y=this.activationAt(x,name,false);return(i?'L':'M')+(i/80*w).toFixed(2)+' '+(h/2-y*h/2.8).toFixed(2);}).join(' ');},
      activationAt(x,name,derivative){if(name==='relu')return derivative?(x>0?1:0):Math.max(0,x);if(name==='sigmoid'){const y=1/(1+Math.exp(-x));return derivative?y*(1-y):y;}const y=Math.tanh(x);return derivative?1-y*y:y;},
      scalarFunction(x,derivative){if(this.functionTab==='activation')return this.activationAt(x,this.activationChoice,derivative);return this.lossChoice==='mse'?(derivative?2*x:x*x):(derivative?(x>0?1:x<0?-1:0):Math.abs(x));},
      chooseFunction(key){if(this.functionTab==='activation')this.activationChoice=key;else this.lossChoice=key;},
      functionY(value){if(this.functionTab==='loss')return 285-value*55;if(this.activationChoice==='relu')return 265-value*55;if(this.activationChoice==='sigmoid')return 255-value*200;return 155-value*100;},
      largeFunctionPath(derivative){const range=this.functionTab==='activation'?4:2;return Array.from({length:241},(_,i)=>{const x=-range+i/240*2*range,y=this.scalarFunction(x,derivative);return(i?'L':'M')+(45+i/240*610).toFixed(2)+' '+this.functionY(y).toFixed(2);}).join(' ');},
      applyFunction(){this.config.activation=this.activationChoice;this.resetExperiment();this.setView('lab');this.notify('已应用 '+this.activationName+'，网络已按相同种子重置。');},
      updateBatchGradient(){const l=Math.max(1,this.selected.layer)-1,j=this.selected.layer?this.selected.node:0;let g=0;for(let i=0;i<engine.data.length;i++)g+=engine.trace(i).gradWeights[l][j][0]/engine.data.length;this.batchGradient=g;},
      applyBatchStep(){if(this.singleStep()){this.updateBatchGradient();this.notify('已使用训练集执行一次 SGD 更新；显示更新后的参数。');}},
      openModel(model){if(model.key==='mlp')this.setView('lab');else{this.selectedModel=model;this.modal='model';}},
      // 快照保存当前参数、历史和冻结状态；恢复时直接载入参数，不重新训练或重算测试指标。
      snapshot(){return {format:'jianwei-experiment',formatVersion:2,engineVersion:NeuroEngine.version,config:JSON.parse(JSON.stringify(this.config)),state:engine.exportState(),history:JSON.parse(JSON.stringify(this.history)),sampleIndex:this.sampleIndex};},
      exportExperiment(){const blob=new Blob([JSON.stringify(this.snapshot(),null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='yuneuro-'+this.config.dataset+'-'+engine.stepCount+'.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);this.notify('实验 JSON 已导出，包含当前参数与真实训练曲线。');},
      // 文件导入与云端载入共用 restore：先在候选引擎上校验配置、参数和历史，校验通过后再替换当前引擎。
      triggerImport(){this.$refs.importFile.click();},
      async importExperiment(e){const file=e.target.files[0];if(!file)return;try{if(file.size>1024*1024)throw new Error('文件超过 1 MB，请使用本原型导出的实验。');const snapshot=JSON.parse(await file.text());this.restore(snapshot);this.notify(this.finalized?'已导入冻结模型及最终评估。':'实验已导入，可以继续训练。');}catch(err){this.notify(err instanceof SyntaxError?'无法读取 JSON，请检查文件格式。':err.message||'实验文件无效。');}finally{e.target.value='';}},
      restore(s){const fail=()=>{throw new Error('实验文件不兼容或参数无效。旧版无独立数据划分的文件不能迁移。');};if(!s||s.format!=='jianwei-experiment'||s.formatVersion!==2||s.engineVersion!==NeuroEngine.version)fail();const c=s.config;if(!c||!Array.isArray(c.hidden)||c.hidden.length<1||c.hidden.length>3||!c.hidden.every(n=>Number.isInteger(n)&&n>=2&&n<=8)||!['tanh','relu','sigmoid'].includes(c.activation)||!['circle','xor','spiral','regression','outliers','cfd'].includes(c.dataset)||!['bce','mse','mae'].includes(c.loss)||!Number.isFinite(c.learningRate)||c.learningRate<.01||c.learningRate>.3||!Number.isInteger(c.seed)||c.seed<1||c.seed>999999)fail();const candidate=NeuroEngine.create({...c,hidden:c.hidden.slice()});const stateConfig=s.state?.config,expectedConfig=candidate.exportState().config;if(!stateConfig||Object.keys(expectedConfig).some(key=>key==='hidden'?JSON.stringify(stateConfig.hidden)!==JSON.stringify(expectedConfig.hidden):stateConfig[key]!==expectedConfig[key])||Object.keys(stateConfig).length!==Object.keys(expectedConfig).length)fail();if(!Number.isInteger(s.state.stepCount)||s.state.stepCount<0||s.state.stepCount>10000)fail();candidate.loadState(s.state);const validMetric=m=>m&&Number.isFinite(m.loss)&&m.loss>=0&&Number.isFinite(m.mae)&&m.mae>=0&&Number.isFinite(m.rmse)&&m.rmse>=0&&(candidate.task==='classification'?Number.isFinite(m.accuracy)&&m.accuracy>=0&&m.accuracy<=1:m.accuracy===null);if(!Array.isArray(s.history)||s.history.length<1||s.history.length>2000)fail();let prev=-1;for(const m of s.history){if(!Number.isInteger(m.step)||m.step<=prev||m.step>s.state.stepCount||!validMetric(m)||!validMetric(m.validation)||m.validation.step!==m.step)fail();prev=m.step;}this.pause();engine=candidate;this.exampleLoaded=false;this.config={...c,hidden:c.hidden.slice()};this.history=JSON.parse(JSON.stringify(s.history));this.sampleIndex=Number.isInteger(s.sampleIndex)&&s.sampleIndex>=0&&s.sampleIndex<engine.data.length?s.sampleIndex:0;this.selected={layer:1,node:0};this.view='lab';this.modal='';this.testExposure=this.readTestExposure();if(engine.finalized&&this.testExposure===0)this.recordTestExposure();this.refresh(true);},
      readSaved(){try{const items=JSON.parse(localStorage.getItem('jianwei-experiments-v2')||'[]');return Array.isArray(items)?items.filter(x=>x?.snapshot?.formatVersion===2).slice(0,5):[];}catch{return [];}},
      saveLocal(){try{const items=this.readSaved(),name=this.datasetTitle()+' · '+this.activationName+' / '+this.lossLabel;items.unshift({id:Date.now(),name,date:new Date().toLocaleString('zh-CN'),snapshot:this.snapshot()});localStorage.setItem('jianwei-experiments-v2',JSON.stringify(items.slice(0,5)));this.notify('已保存到当前浏览器，最多保留最近 5 个实验。');}catch{this.notify('浏览器无法保存，请导出 JSON 备份。');}},
      openSaved(){this.savedExperiments=this.readSaved();this.modal='saved';},
      loadSaved(i){try{this.restore(this.savedExperiments[i].snapshot);this.notify(this.finalized?'已载入冻结模型及最终评估。':'已载入本地实验，可以继续训练。');}catch(e){this.notify(e.message);}},
      deleteSaved(i){try{const items=this.savedExperiments.slice();items.splice(i,1);localStorage.setItem('jianwei-experiments-v2',JSON.stringify(items));this.savedExperiments=items;this.notify('已移除这个本地实验。');}catch{this.notify('无法修改浏览器存储。');}},
      datasetTitle(){return {circle:'环形分类',xor:'异或分类',spiral:'螺旋分类',regression:'函数回归',outliers:'离群点回归',cfd:'CFD 速度代理'}[this.config.dataset];},
      readTestExposure(){try{const key=this.config.dataset+':'+this.config.seed+':'+engine.dataVersion+':'+engine.splitVersion;const map=JSON.parse(localStorage.getItem('jianwei-test-exposure')||'{}');return Number(map[key])||0;}catch{return 0;}},
      recordTestExposure(){this.testExposure=this.readTestExposure()+1;try{const key=this.config.dataset+':'+this.config.seed+':'+engine.dataVersion+':'+engine.splitVersion;const map=JSON.parse(localStorage.getItem('jianwei-test-exposure')||'{}');map[key]=this.testExposure;localStorage.setItem('jianwei-test-exposure',JSON.stringify(map));}catch{}},
      conditionSplit(q){this.revision;for(const split of ['train','validation','test'])if(engine.splits[split].some(s=>Math.abs(s.x[1]-q)<1e-8))return {train:'训练',validation:'验证',test:'测试'}[split];return '';},
      finalizeExperiment(){if(this.finalized)return;this.pause();const q=this.cfdConditions[this.plotCondition];engine.finalize();this.recordTestExposure();this.refresh(false);if(this.config.dataset==='cfd')this.plotCondition=Math.max(0,this.cfdConditions.indexOf(q));this.notify('已冻结当前参数，并完成测试集最终评估。');},
      launchCase(item){this.pause();if(item.view==='cfd'){this.setView('cfd');return;}if(item.view==='compare'){this.comparisonPreset={baseConfig:item.config,factor:'activation',leftValue:'tanh',rightValue:'relu',...item.comparison};this.setView('compare');return;}this.config={hidden:[4,3],activation:'tanh',learningRate:.08,dataset:'circle',seed:42,loss:'bce',...item.config};if(['regression','outliers','cfd'].includes(this.config.dataset)&&this.config.loss==='bce')this.config.loss='mse';this.resetExperiment();this.setView(item.view||'lab');this.notify('已载入案例：'+item.title);},
      launchCFD(config){this.config={hidden:[6,4],activation:'tanh',learningRate:.05,dataset:'cfd',seed:42,loss:'mse',...config};this.resetExperiment();this.setView('lab');},
      launchCFDComparison(preset){this.comparisonPreset=preset||{baseConfig:{hidden:[6,4],activation:'tanh',learningRate:.05,dataset:'cfd',seed:42,loss:'mse'},factor:'loss',leftValue:'mse',rightValue:'mae'};this.setView('compare');},
      closeModal(){this.modal='';}
    }
  });
})();
