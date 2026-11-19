(function () {
  'use strict';
  const copy = value => JSON.parse(JSON.stringify(value));
  let database;
  // 使用独立数据库保留各模型检查点；不改变旧 MLP 的存储键或云端格式。
  function storage(mode, key, value) {
    if (!database) database = new Promise((resolve,reject) => {
      if (!window.indexedDB) { reject(new Error('浏览器不支持实验存储，请使用 JSON 导出备份。')); return; }
      const request = indexedDB.open('yuneuro-model-workbench',1);
      request.onupgradeneeded = () => request.result.createObjectStore('experiments');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('实验存储无法打开；不会自动丢弃当前实验。'));
    });
    return database.then(db => new Promise((resolve,reject) => {
      const transaction = db.transaction('experiments',mode==='get'?'readonly':'readwrite');
      const store = transaction.objectStore('experiments');
      const request = mode==='get'?store.get(key):store.put(value,key);
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(new Error('实验保存失败，可能空间不足。请导出当前实验后再操作。'));
    }));
  }
  function validHistory(history, step) {
    if (!Array.isArray(history) || !history.length || history.length>10001) throw new Error('指标历史格式无效。');
    let previous = -1;
    for (const item of history) {
      if (!item || !Number.isInteger(item.step) || item.step<=previous || item.step>step || !Number.isFinite(item.train) || item.train<0 || !Number.isFinite(item.validation) || item.validation<0) throw new Error('指标历史含不合法数值或更新顺序。');
      previous = item.step;
    }
    if (previous!==step) throw new Error('指标历史与模型检查点不同步。');
  }
  Vue.component('multi-model-lab', {
    template: `<section class="mw-workbench" aria-label="多模型工作台">
      <div class="mw-top">
        <label class="mw-model-picker">模型方案<select ref="modelSelect" aria-label="选择训练模型" :value="activeId" @change="switchModel($event.target.value)" :disabled="busy"><option v-for="m in models" :key="m.id" :value="m.id">{{m.name}}</option></select></label>
        <div class="mw-model-context"><strong>{{manifest.architecture || manifest.name}}</strong><span>{{manifest.strategy || manifest.task}}</span><small>浏览器 CPU 真实训练 · 本地独立存档</small></div>
        <div class="mw-status"><span :class="['status-led',{running}]"></span>{{busy?'载入中':frozen?'已冻结':running?'正在训练':'已暂停'}}<span class="mw-param">{{info.parameterCount || 0}} 个参数</span></div>
      </div>
      <div v-if="error" class="mw-error" role="alert">{{error}}<button type="button" @click="error=''" aria-label="关闭错误提示">×</button></div>
      <p v-if="message" class="mw-message" role="status">{{message}}</p>
      <div class="mw-experiment-toolbar" v-if="activeId">
          <div class="mw-sample-picker"><label class="mw-field">观察训练样本<select ref="sampleSelect" aria-label="观察训练样本" :value="sampleIndex" @change="selectSample($event.target.value)" :disabled="busy"><option v-for="n in sampleOptions" :key="n" :value="n">样本 #{{n+1}}</option></select></label><div class="mw-sample-navigation" role="group" aria-label="训练样本切换"><button class="button quiet" type="button" :disabled="busy||sampleIndex<=0" @click="selectSample(sampleIndex-1)">上一个样本</button><button class="button quiet" type="button" :disabled="busy||sampleIndex>=sampleCount-1" @click="selectSample(sampleIndex+1)">下一个样本</button></div><p class="mw-help mw-sample-status" aria-live="polite">正在观察样本 #{{sampleIndex+1}} / {{sampleCount}}；切换样本不改变训练参数或训练批次。</p></div>
          <div class="mw-training"><button type="button" class="button primary" :disabled="busy||frozen||computing||!canTrain" @click="running?pause():start()">{{running?'暂停训练':'开始训练'}}</button><button type="button" class="button" :disabled="busy||running||frozen||computing||!canStep" @click="singleStep">单次更新</button><span>更新 <b>{{train.step || 0}}</b> / 10,000</span><small v-if="!canTrain">此插件未开放训练能力。</small></div>
          <div class="mw-training-context" v-if="trainingScope"><span data-testid="observation-scope">观察对象：训练样本 #{{sampleIndex+1}}；{{frozen?'当前仅作只读观察。':(trainingScope.next.indices.includes(sampleIndex)?'属于':'不属于')+'下次更新使用的数据。'}}</span><span data-testid="training-next-scope">{{frozen?'已冻结，当前不能更新参数。':'下次更新将使用：'+scopeLabel(trainingScope.next)+' · '+trainingScope.optimizer}}</span><span data-testid="training-last-scope" v-if="trainingScope.last">上次更新使用：{{scopeLabel(trainingScope.last)}} · 梯度对应更新前的参数状态 {{trainingScope.last.parameterStep}}</span></div>
      </div>
      <component v-if="explanationView" :is="explanationView" :observation="observation" :sample-index="sampleIndex" :step="train.step||0" :running="running" :busy="busy"></component>
      <training-update-replay v-if="replaySupported" :record="replayRecord" :running="running"></training-update-replay>
      <div class="mw-layout" v-if="activeId">
        <section class="panel mw-config" aria-labelledby="mw-config-title"><div class="panel-heading"><h2 id="mw-config-title">实验配置</h2><span class="subtle">{{taskLabel}}</span></div>
          <div class="mw-config-content"><p class="mw-data-name">{{manifest.datasetLabel}}</p><p class="mw-input-spec">{{manifest.inputDescription}}</p>
            <label v-for="field in manifest.configSchema" :key="field.key" class="mw-field">{{field.label}}<select v-if="field.type!=='number'" :aria-label="field.label" v-model="draft[field.key]" :disabled="busy||running"><option v-for="option in field.options" :key="String(option.value)" :value="option.value">{{option.label}}</option></select><input v-else type="number" :aria-label="field.label" v-model.number="draft[field.key]" :min="field.min" :max="field.max" :step="field.step||'any'" :disabled="busy||running"></label>
            <button class="button full-width" type="button" :disabled="busy||running||computing" @click="resetSession">应用配置并新建实验</button>
            <p class="mw-help">{{dirty?'配置尚未应用，当前观察仍来自原实验。':'修改配置后新建实验；不会把旧权重解释为新结构。'}}</p>
            <div class="mw-splits"><div><span>训练集</span><b>{{info.splitInfo&&info.splitInfo.train}}</b></div><div><span>验证集</span><b>{{info.splitInfo&&info.splitInfo.validation}}</b></div><div><span>测试集</span><b>{{info.splitInfo&&info.splitInfo.test}}</b></div></div>
            <p class="mw-help">测试集仅在冻结后终评；PINN 数量指内部坐标，已知壁面另列。</p>
          </div>
        </section>
        <section class="panel mw-network" aria-labelledby="mw-network-title"><div class="panel-heading"><h2 id="mw-network-title">计算结构与训练变化</h2><div class="mw-view-toggle" role="group" aria-label="结构视图维度"><button type="button" :aria-pressed="dimension==='2d'" @click="setDimension('2d')">二维</button><button type="button" :disabled="!canView3d" :aria-pressed="dimension==='3d'" @click="setDimension('3d')">三维</button></div></div>
          <div class="mw-graph-controls"><label class="mw-field">观察方式<select aria-label="计算图观察方式" v-model="graphMode" @change="drawNetwork"><option value="response">当前响应强度</option><option value="change">本次更新变化</option></select></label><div class="mw-live-values"><span class="mw-mode-badge" data-testid="graph-effective-mode">实际显示：{{graphVisual.mode==='change'?'更新差值':'当前值'}}</span><span>观察样本 #{{sampleIndex+1}} · 更新 {{train.step||0}}</span><span v-if="graphVisual.changeReady">最大 |Δ节点值| {{number(graphVisual.nodeDeltaMax)}}<br>最大 |Δ连线值| {{number(graphVisual.edgeDeltaMax)}}</span><span v-else>尚无同一样本的更新对照，当前显示响应。</span></div><button type="button" class="button quiet mw-sync-view" @click="syncObservationMode">同步到张量</button></div>
          <p class="mw-help mw-axis-note" v-if="graph.axisNote">{{graph.axisNote}}</p><canvas ref="network" class="mw-network-canvas" role="img" :aria-label="manifest.name+'的'+(dimension==='3d'?'三维':'二维')+'计算结构；'+(graph.axisNote||'节点可在下方选择')" @pointerdown="dragStart" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragEnd"></canvas>
          <div class="mw-camera" v-if="dimension==='3d'"><span>拖动旋转结构</span><button class="button quiet" type="button" @click="orbit(-.2,0)" aria-label="向左旋转三维结构">左转</button><button class="button quiet" type="button" @click="orbit(.2,0)" aria-label="向右旋转三维结构">右转</button><button class="button quiet" type="button" @click="orbit(0,.15)" aria-label="向上旋转三维结构">俯仰</button><button class="button quiet" type="button" @click="resetCamera">复位</button></div>
          <div class="mw-graph-note"><div class="mw-graph-legend"><span>紫：正值／增加</span><span>青：负值／减少</span><span>灰线：固定运算关系</span></div><span>{{graphVisual.mode==='change'?'节点颜色、大小和连线粗细按本次更新的最大绝对变化缩放；零变化保持淡色。':'节点颜色、大小随响应幅度变化，连线粗细随数值幅度变化；使用固定单调尺度。'}}</span><span>{{graph.edgeValueLabel || '连线表示插件声明的计算关系。'}}</span>{{observation.summary || '网络拓扑通常保持不变；变化的是响应与参数。可点击节点查看数值。'}}<span v-if="dimension==='3d'">三维表示结构布局，与数据维数不同。</span></div>
        </section>
        <section class="panel mw-inspector" aria-labelledby="mw-observation-title"><div class="panel-heading"><h2 id="mw-observation-title">真实计算观察</h2></div><div class="mw-inspector-content">
          <div class="mw-sample-values" v-if="observation.sample"><div><span>预测</span><b>{{number(observation.sample.prediction)}}</b></div><div><span>目标／参考</span><b>{{number(observation.sample.target)}}</b></div></div>
          <div class="mw-tensor-controls"><label class="mw-field">观察内容<select aria-label="选择观察张量" :value="tensorIndex" @change="selectTensor($event.target.value)"><option v-for="(t,i) in tensors" :key="i" :value="i">{{t.label}}</option></select></label><label class="mw-field">张量观察方式<select aria-label="张量观察方式" v-model="tensorMode" @change="drawTensor"><option value="response">当前数值</option><option value="change">本次更新变化</option></select></label></div>
          <div class="mw-tensor-info" v-if="tensor">尺寸 {{tensor.shape.join(' × ')}}<span v-if="tensor.axes&&tensor.axes.length">坐标轴：{{tensor.axes.join(' × ')}}</span><span>{{tensor.scope}}</span><span class="mw-mode-badge" data-testid="tensor-effective-mode">实际显示：{{tensorVisual.mode==='change'?'更新差值':'当前值'}}</span><span v-if="tensorMode==='change'&&!tensorVisual.changeReady">尚无有效对照，暂显示当前值。</span><span>{{tensorRange}}</span></div>
          <canvas ref="tensor" class="mw-tensor-canvas" role="img" tabindex="0" :aria-label="tensor?tensor.label+'的真实数值热力图；点击或用方向键选择格子':'当前没有观察张量'" @click="selectTensorCell" @keydown="moveTensorCell"></canvas>
          <div class="mw-color-legend"><span>{{tensorVisual.mode==='change'?'减少':'负值'}}</span><span>{{tensorVisual.mode==='change'?'增加':'正值'}}</span></div>
          <div class="mw-tensor-cell-detail" v-if="selectedTensorCell" :aria-live="running?'off':'polite'"><strong>{{tensorCoordinate}}</strong><span>当前值：<b data-testid="tensor-cell-current">{{tensorNumber(selectedTensorCell.value)}}</b></span><template v-if="tensorVisual.changeReady"><span>上次更新前：<b data-testid="tensor-cell-before">{{tensorNumber(selectedTensorCell.previousValue)}}</b></span><span>本次 Δ：<b data-testid="tensor-cell-delta">{{tensorNumber(selectedTensorCell.delta)}}</b></span><small>同一样本、同一格子的参数更新前后对照；固定输入的 Δ 为零。梯度张量仍以其标明的计算范围与时刻为准。</small></template><small v-else>尚无同一样本的更新对照，当前显示数值。点击“单次更新”建立对照。</small><small>点击格子或使用方向键查看更多有效位；高维张量按末轴分列展开。</small></div>
          <label class="mw-field" v-if="graph.nodes.length">结构节点<select aria-label="选择结构节点" v-model="nodeId" @change="drawNetwork"><option v-for="n in graph.nodes" :key="n.id" :value="n.id">{{n.label}}</option></select></label><div class="mw-node-value" v-if="selectedNode">{{selectedNode.label}}：{{number(selectedNode.value)}}<span v-if="graphVisual.changeReady">本次 Δ：{{number(selectedVisualNode&&selectedVisualNode.delta)}}</span></div>
        </div></section>
        <section class="panel mw-solution" v-if="observation.curves&&observation.curves.length"><div class="panel-heading"><h2>预测解与解析参考</h2><span class="subtle">当前训练坐标的核验；非三维流场</span></div><canvas ref="solution" class="mw-solution-canvas" role="img" aria-label="PINN 当前参数的速度剖面与解析参考"></canvas><div class="mw-loss-legend"><span v-for="curve in observation.curves" :key="curve.label">{{curve.label}}</span><small>横轴：无量纲坐标 z；纵轴：无量纲速度 u</small></div><p class="mw-help mw-optimizer" v-if="observation.notes">{{observation.notes.join(' ')}}</p></section>
      </div>
      <div class="mw-bottom" v-if="activeId">
        <section class="panel mw-metrics"><div class="panel-heading"><h2>训练与验证</h2><span class="subtle">仅比较同一任务与损失定义</span></div><div class="mw-metric-values"><div><span>训练损失</span><strong>{{number(train.loss)}}</strong></div><div><span>验证损失</span><strong>{{number(validation.loss)}}</strong></div><div><span>{{validation.accuracy!=null?'验证准确率':'验证 RMSE'}}</span><strong>{{validation.accuracy!=null?(validation.accuracy*100).toFixed(1)+'%':number(validation.rmse)}}</strong></div></div><canvas ref="loss" class="mw-loss-canvas" role="img" aria-label="当前实验真实训练与验证损失曲线"></canvas><div class="mw-loss-legend"><span>● 训练集</span><span>● 验证集</span><small>横轴：参数更新次数；纵轴：损失</small></div><p class="mw-help mw-optimizer">{{info.optimizer || '小批次 SGD；一次调用对应一次参数更新'}}<span v-if="info.limits">{{info.limits}}</span></p></section>
        <section class="panel mw-storage"><div class="panel-heading"><h2>实验与最终评估</h2></div><div class="mw-storage-content"><div class="mw-file-actions"><button class="button" type="button" :disabled="busy||computing" @click="save">保存检查点</button><button class="button" type="button" :disabled="busy||computing" @click="exportFile">导出 JSON</button><button class="button quiet" type="button" :disabled="busy||running||computing" @click="$refs.importFile.click()">导入实验</button><input ref="importFile" type="file" accept=".json,application/json" hidden @change="importFile"></div><p class="mw-help">各模型分别保留最近一次本地检查点。切换前自动保存，切回恢复并暂停；JSON 可离线备份。新模型暂不上传旧版云档案。</p>
          <p v-if="exposure>0&&!frozen" class="mw-exposure">本地记录显示，该案例测试集此前已查看 {{exposure}} 次；调参后不能再称为未见测试。</p>
          <div v-if="!frozen&&!confirmFinal"><button class="button mw-finalize" type="button" :disabled="busy||running||computing" @click="confirmFinal=true">冻结并最终评估</button><p class="mw-help">训练和验证不计算测试指标。</p></div>
          <div v-if="confirmFinal&&!frozen" class="mw-confirm"><p>终评将冻结当前参数。之后仅查看缓存，继续开发须新建实验；已见测试提醒仍会保留。</p><button class="button primary" type="button" @click="finalize">确认冻结</button><button class="button quiet" type="button" @click="confirmFinal=false">取消</button></div>
          <div v-if="frozen" class="mw-test-result"><strong>已冻结 · 终评缓存</strong><span>测试损失 {{number(testMetrics&&testMetrics.loss)}}</span><span>测试 RMSE {{number(testMetrics&&testMetrics.rmse)}}</span><span v-if="testMetrics&&testMetrics.accuracy!=null">测试准确率 {{(testMetrics.accuracy*100).toFixed(1)}}%</span></div>
        </div></section>
      </div>
    </section>`,
    data() { return {models:[],activeId:'',experimentId:'',manifest:{},draft:{},appliedConfig:{},info:{},train:{},validation:{},observation:{},trainingScope:null,replaySupported:false,replayRecord:null,history:[],sampleIndex:0,tensorIndex:0,tensorMode:'response',tensorCellIndex:0,nodeId:'',dimension:'2d',graphMode:'response',yaw:.55,pitch:-.22,running:false,computing:false,busy:false,frozen:false,testMetrics:null,exposure:0,confirmFinal:false,error:'',message:''}; },
    computed: {
      dirty() { return JSON.stringify(this.draft)!==JSON.stringify(this.appliedConfig); },
      taskLabel() {return {classification:'二分类',regression:'回归'}[this.manifest.task]||this.manifest.task;},
      canTrain() {const c=this.manifest.capabilities||{};return !!(c.training??c.train);},
      canStep() {const c=this.manifest.capabilities||{};return !!(c.singleStep??c.step??this.canTrain);},
      canView3d() {const c=this.manifest.capabilities||{};return !!(c.view3d??c.graph3d??c.graph);},
      explanationView() {const name=window.YUNModelViews?.[this.observation.explanation?.kind];return typeof name==='string'&&Vue.options.components[name]?name:null;},
      tensors() { return this.observation.tensors || []; },
      tensor() { return this.tensors[this.tensorIndex] || null; },
      tensorVisual() {return YUNModelGraph.buildTensor(this.tensor,this._tensorBefore?.[this.tensorIndex],this.tensorMode);},
      selectedTensorCell() {return this.tensorVisual.cells[this.tensorCellIndex] || null;},
      tensorCoordinate() {
        if(this.tensor?.valueLabels?.[this.tensorCellIndex])return this.tensor.valueLabels[this.tensorCellIndex];
        const shape=this.tensor?.shape||[];let remainder=this.tensorCellIndex;const indices=[];
        for(let axis=shape.length-1;axis>=0;axis--){indices[axis]=remainder%shape[axis];remainder=Math.floor(remainder/shape[axis]);}
        return indices.map((index,axis)=>(this.tensor.axes?.[axis] || '轴 '+(axis+1))+' '+(index+1)).join(' · ') || '元素 '+(this.tensorCellIndex+1);
      },
      tensorRange() {const values=this.tensorVisual.values.filter(Number.isFinite);if(!values.length)return '';return '当前值范围 '+this.number(Math.min(...values))+' 至 '+this.number(Math.max(...values))+'；'+(this.tensorVisual.mode==='change'?'颜色按本张量本次最大 |Δ| '+this.number(this.tensorVisual.maxAbsDelta)+' 缩放。':'颜色使用固定单调尺度 |v| / (1 + |v|)，不随每帧最大值改变。');},
      graph() { return this.observation.graph || {nodes:[],edges:[]}; },
      graphVisual() {return YUNModelGraph.build(this.graph,this._graphBefore,this.graphMode);},
      selectedVisualNode() {return this.graphVisual.nodes.find(n=>n.id===this.nodeId);},
      selectedNode() { return this.graph.nodes.find(n => n.id===this.nodeId); },
      sampleCount() {const count=this.info.splitInfo?.train;return Number.isInteger(count)&&count>0?count:0;},
      sampleOptions() { return Array.from({length:this.sampleCount},(_,i)=>i); }
    },
    created() { this._session = null; this._token = 0; this._pending = null; this._exposures = {}; this._graphBefore=null;this._tensorBefore=null;this._graphComparison=null;this._graphPositions=new Map();this._tensorPositions=[]; },
    async mounted() {
      this.models = YUNModelRegistry.list();
      this._resize = () => this.drawAll();
      window.addEventListener('resize',this._resize);
      this._observer = new ResizeObserver(this._resize); this._observer.observe(this.$el);
      this._pageHide = () => { this.pause(); if (this._session) this.saveCurrent().catch(()=>{}); };
      window.addEventListener('pagehide',this._pageHide);
      try { this._exposures = await storage('get','__exposures__') || {}; } catch(e) { this.error=e.message; }
      if (this.models.length) await this.switchModel(this.models[0].id);
    },
    beforeDestroy() { this.pause(); this._observer?.disconnect(); window.removeEventListener('resize',this._resize); window.removeEventListener('pagehide',this._pageHide); },
    methods: {
      number(value) { if (Array.isArray(value)) return value.map(this.number).join(', '); return Number.isFinite(value)?(Math.abs(value)>0&&Math.abs(value)<.001?value.toExponential(2):value.toFixed(4)):'—'; },
      tensorNumber(value) {return Number.isFinite(value)?value===0?'0':Math.abs(value)<.001?value.toExponential(6):Number(value.toPrecision(8)).toString():'—';},
      exposureKey(manifest=this.manifest,config=this.appliedConfig) { return (manifest.datasetKey || manifest.id)+':'+JSON.stringify((manifest.dataKeyFields||[]).map(key=>[key,config[key]])); },
      pause() { this.running=false; this._token++; clearTimeout(this._timer); },
      clearComparison() {this._graphBefore=null;this._tensorBefore=null;this._graphComparison=null;this.replayRecord=null;},
      scopeLabel(scope) {if(!scope)return '—';if(this.trainingScope?.kind==='physics')return '全部 '+scope.count+' 个训练配点 + '+scope.boundaryCount+' 个已知壁面';if(this.trainingScope?.kind==='full')return '全部 '+scope.count+' 个训练样本';return scope.indices.map(index=>'#'+(index+1)).join('、')+'（批量 '+scope.count+'）';},
      syncObservationMode() {this.tensorMode=this.graphMode;this.$nextTick(this.drawAll);},
      normalizeTensorCell() {const length=this.tensor?.values?.flat(Infinity).length || 0;if(!Number.isInteger(this.tensorCellIndex)||this.tensorCellIndex<0||this.tensorCellIndex>=length)this.tensorCellIndex=0;},
      viewState() {return {dimension:this.dimension,graphMode:this.graphMode,sampleIndex:this.sampleIndex,tensorIndex:this.tensorIndex,tensorMode:this.tensorMode,tensorCellIndex:this.tensorCellIndex,nodeId:this.nodeId,yaw:this.yaw,pitch:this.pitch};},
      envelope() { return {format:'yuneuro-workbench',version:1,experimentId:this.experimentId,modelId:this.activeId,pluginVersion:this.manifest.version,config:copy(this.appliedConfig),checkpoint:this._session.checkpoint(),history:copy(this.history),view:this.viewState(),testExposure:this.exposure}; },
      async saveCurrent() { if (this._session) await storage('put',this.activeId,this.envelope()); },
      async switchModel(id) {
        if (this.busy || id===this.activeId) return;
        this.pause(); this.busy=true; this.error='';
        try {
          if (this._pending) await this._pending;
          await this.saveCurrent();
          const loaded = await YUNModelRegistry.load(id);
          const saved = await storage('get',id);
          const candidate = loaded.plugin.create(saved ? saved.config : copy(loaded.descriptor.defaultConfig));
          if (saved) this.validateEnvelope(saved,candidate,loaded.descriptor);
          this.activate(loaded,candidate,saved);
          this.message = saved?'已恢复 '+loaded.descriptor.name+' 的检查点，当前暂停。':'已建立 '+loaded.descriptor.name+' 的新实验。';
        } catch(e) { this.error=e.message; this.$nextTick(()=>{if(this.$refs.modelSelect)this.$refs.modelSelect.value=this.activeId;}); }
        finally { this.busy=false; }
      },
      validateEnvelope(saved,candidate,descriptor) {
        if (!saved || saved.format!=='yuneuro-workbench' || saved.version!==1 || typeof saved.experimentId!=='string' || !/^[0-9a-f-]{36}$/.test(saved.experimentId) || saved.modelId!==descriptor.id || saved.pluginVersion!==descriptor.version || !Number.isInteger(saved.testExposure) || saved.testExposure<0) throw new Error('实验文件版本或模型不兼容。');
        candidate.restore(saved.checkpoint);
        if (JSON.stringify(candidate.describe().config)!==JSON.stringify(saved.config)) throw new Error('存档配置与模型检查点不一致。');
        validHistory(saved.history,candidate.metrics().step);
      },
      activate(loaded,candidate,saved,retainedView) {
        // 先核验观察能力再替换当前会话；损坏插件不能留下半切换状态。
        candidate.describe();candidate.metrics();candidate.metrics('validation');candidate.observe(0);
        const previous = this._session;
        this._session=candidate; this.activeId=loaded.descriptor.id; this.manifest=loaded.descriptor;this.experimentId=saved?.experimentId || crypto.randomUUID();
        this.appliedConfig=copy(candidate.describe().config); this.draft=copy(this.appliedConfig);
        const view=retainedView || saved?.view || {};
        this.dimension=['2d','3d'].includes(view.dimension)?view.dimension:'2d';
        this.graphMode=['response','change'].includes(view.graphMode)?view.graphMode:'response';this.clearComparison();this.replaySupported=typeof candidate.lastUpdateTrace==='function';
        this.sampleIndex=Number.isInteger(view.sampleIndex)&&view.sampleIndex>=0&&view.sampleIndex<candidate.describe().splitInfo.train?view.sampleIndex:0;
        this.tensorIndex=Number.isInteger(view.tensorIndex)&&view.tensorIndex>=0?view.tensorIndex:0;
        this.tensorMode=['response','change'].includes(view.tensorMode)?view.tensorMode:'response';
        this.tensorCellIndex=Number.isInteger(view.tensorCellIndex)&&view.tensorCellIndex>=0?view.tensorCellIndex:0;
        this.nodeId=typeof view.nodeId==='string'?view.nodeId:'';
        this.yaw=Number.isFinite(view.yaw)?view.yaw:.55; this.pitch=Number.isFinite(view.pitch)?Math.max(-1.2,Math.min(1.2,view.pitch)):-.22;
        this.history=saved?copy(saved.history):[]; this.confirmFinal=false;
        this.exposure=Math.max(saved?.testExposure||0,this._exposures[this.exposureKey()]||0,candidate.checkpoint().testExposure||0);
        this.refresh(); if(previous)previous.dispose();
      },
      refresh() {
        this.info=this._session.describe(); this.train=this._session.metrics(); this.validation=this._session.metrics('validation');this.trainingScope=this._session.trainingContext?.() || null;
        if(this._graphComparison&&(this._graphComparison.step!==this.train.step||this._graphComparison.sampleIndex!==this.sampleIndex||this._graphComparison.experimentId!==this.experimentId))this.clearComparison();
        const checkpoint=this._session.checkpoint(); this.frozen=!!checkpoint.finalized; this.testMetrics=checkpoint.testMetrics;
        this.observation=this._session.observe(this.sampleIndex);
        if (this.tensorIndex>=this.tensors.length)this.tensorIndex=0;
        this.normalizeTensorCell();
        if(!this.graph.nodes.some(n=>n.id===this.nodeId))this.nodeId=this.graph.nodes.find(n=>n.layer>0)?.id || this.graph.nodes[0]?.id || '';
        if (!this.history.length || this.history[this.history.length-1].step!==this.train.step) this.history.push({step:this.train.step,train:this.train.loss,validation:this.validation.loss});
        if(this.history.length>800)this.history=this.history.filter((_,i,array)=>i===0||i%2===0||i===array.length-1);
        this.$nextTick(this.drawAll);
      },
      async resetSession() {
        if (this.busy||this.running||this.computing)return;
        this.pause();this.busy=true;this.error='';
        try {
          const retainedView=this.viewState(),previousDataKey=this.exposureKey();
          await this.saveCurrent();
          const loaded=await YUNModelRegistry.load(this.activeId);
          const candidate=loaded.plugin.create(copy(this.draft));
          // 新建实验重置训练状态，但保留仍有效的观察位置；编号不等同于样本身份。
          this.activate(loaded,candidate,null,retainedView);
          const selectionMessage=this.sampleIndex===retainedView.sampleIndex?'已保留观察样本 #'+(this.sampleIndex+1)+'。':'原样本编号超出新训练集范围，已切换到样本 #1。';
          const dataMessage=this.exposureKey()!==previousDataKey?'数据配置已改变，同一编号可能对应不同数据。':'';
          this.message='已新建实验；'+selectionMessage+dataMessage+'先前终评接触记录继续保留。旧参数不会用于新结构。';
          await this.saveCurrent();
        } catch(e) {this.error=e.message;} finally{this.busy=false;}
      },
      async singleStep() {
        if(this.computing||this.busy||this.frozen||!this.canTrain||this.train.step>=10000)return;
        this.computing=true; const session=this._session;
        const observedIndex=this.sampleIndex,experimentId=this.experimentId;
        this._pending=(async()=>{
          const before=session.observe(observedIndex),beforeGraph=copy(before.graph||{nodes:[],edges:[]}),beforeTensors=copy(before.tensors||[]);
          await session.trainStep();
          if(this._session===session){
            this.clearComparison();
            if(this.sampleIndex===observedIndex){this._graphBefore=beforeGraph;this._tensorBefore=beforeTensors;this._graphComparison={sampleIndex:observedIndex,experimentId,step:session.metrics().step};}
            this.refresh();
            const trace=session.lastUpdateTrace?.();
            if(this.sampleIndex===observedIndex&&trace?.toStep===this.train.step&&trace.fromStep===trace.toStep-1){
              this.replayRecord=Object.freeze(copy({...trace,modelId:this.activeId,modelName:this.manifest.name,experimentId,observation:{sampleIndex:observedIndex,before:before.sample,after:this.observation.sample}}));
            }
          }
        })();
        try {await this._pending;} catch(e){this.pause();this.error=e.message;} finally{this.computing=false;this._pending=null;}
      },
      start() {
        if(this.running||this.frozen||this.busy||!this.canTrain)return;
        this.running=true;const token=++this._token;
        const tick=async()=>{
          if(!this.running||token!==this._token)return;
          await this.singleStep();
          if(this.train.step>=10000){this.pause();this.message='已达到本次实验 10,000 次更新上限。';return;}
          if(this.running&&token===this._token)this._timer=setTimeout(tick,30);
        };tick();
      },
      async save() {this.error='';try{await this.saveCurrent();this.message='检查点已保存到当前浏览器；包含参数、优化器、曲线与冻结状态。';}catch(e){this.error=e.message;}},
      exportFile() {const blob=new Blob([JSON.stringify(this.envelope(),null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download='yuneuro-'+this.activeId+'-'+this.train.step+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);},
      async importFile(event) {
        const file=event.target.files[0];event.target.value='';if(!file)return;
        this.pause();this.busy=true;this.error='';
        try {
          if(file.size>2*1024*1024)throw new Error('实验文件超过本阶段 2 MB 上限。');
          const saved=JSON.parse(await file.text());const loaded=await YUNModelRegistry.load(saved.modelId);
          const candidate=loaded.plugin.create(saved.config);this.validateEnvelope(saved,candidate,loaded.descriptor);
          const frozenRecord=await storage('get','__frozen__:'+saved.experimentId);
          if(frozenRecord && JSON.stringify(frozenRecord.checkpoint)!==JSON.stringify(saved.checkpoint))throw new Error('该实验已经终评，不能用旧档案解除冻结或替换冻结参数；请新建实验。');
          saved.testExposure=Math.max(saved.testExposure,this._exposures[this.exposureKey(loaded.descriptor,saved.config)]||0,saved.checkpoint.testExposure||0);
          await this.saveCurrent();await storage('put',saved.modelId,saved);
          this.activate(loaded,candidate,saved);this.message='实验已完整恢复；没有重新计算测试集。';
        }catch(e){this.error='导入失败，原实验保留：'+e.message;}finally{this.busy=false;}
      },
      async finalize() {
        if(this.busy||this.frozen)return;
        this.pause();this.error='';this.busy=true;
        try{this.testMetrics=this._session.finalizeTest();this.frozen=true;this.confirmFinal=false;this.exposure++;
          this._exposures[this.exposureKey()]=Math.max(this.exposure,this._exposures[this.exposureKey()]||0);
          await storage('put','__exposures__',this._exposures);this.refresh();await storage('put','__frozen__:'+this.experimentId,this.envelope());await this.saveCurrent();this.message='已冻结并缓存终评结果；后续恢复直接读取缓存。';
        }catch(e){this.error=e.message;}finally{this.busy=false;}
      },
      selectSample(value){
        if(this.busy||!this._session)return;
        const index=typeof value==='number'?value:typeof value==='string'&&/^(0|[1-9]\d*)$/.test(value)?Number(value):NaN;
        try{
          if(!Number.isInteger(index)||index<0||index>=this.sampleCount)throw new Error('请选择当前训练集中的有效样本编号。');
          // 先读取成功再替换选择，避免无效索引留下半更新的界面。
          const observation=this._session.observe(index);
          this.sampleIndex=index;this.observation=observation;this.clearComparison();this.normalizeTensorCell();this.error='';
          this.$nextTick(this.drawAll);
        }catch(e){this.error=e.message;this.$nextTick(()=>{if(this.$refs.sampleSelect)this.$refs.sampleSelect.value=String(this.sampleIndex);});}
      },
      selectTensor(value){this.tensorIndex=Number(value);this.normalizeTensorCell();this.$nextTick(this.drawTensor);},
      selectTensorCell(event){const rect=this.$refs.tensor.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;const cell=this._tensorPositions.find(cell=>x>=cell.x&&x<=cell.x+cell.width&&y>=cell.y&&y<=cell.y+cell.height);if(cell){this.tensorCellIndex=cell.index;this.drawTensor();}},
      moveTensorCell(event){const moves={ArrowLeft:-1,ArrowRight:1,ArrowUp:-this.tensorVisual.columns,ArrowDown:this.tensorVisual.columns,Home:-this.tensorCellIndex,End:this.tensorVisual.cells.length-1-this.tensorCellIndex};if(!Object.hasOwn(moves,event.key))return;event.preventDefault();this.tensorCellIndex=Math.max(0,Math.min(this.tensorVisual.cells.length-1,this.tensorCellIndex+moves[event.key]));this.drawTensor();},
      setDimension(value){this.dimension=value;this.$nextTick(this.drawNetwork);},
      orbit(dx,dy){this.yaw+=dx;this.pitch=Math.max(-1.2,Math.min(1.2,this.pitch+dy));this.drawNetwork();},
      resetCamera(){this.yaw=.55;this.pitch=-.22;this.drawNetwork();},
      dragStart(event){this._drag={x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,moved:false};if(this.dimension==='3d')event.target.setPointerCapture(event.pointerId);},
      dragMove(event){if(!this._drag)return;const drag=this._drag;drag.moved=drag.moved||Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY)>6;if(this.dimension==='3d'&&drag.moved)this.orbit((event.clientX-drag.x)*.008,(event.clientY-drag.y)*.008);drag.x=event.clientX;drag.y=event.clientY;},
      dragEnd(event){if(this._drag&&!this._drag.moved&&event.type!=='pointercancel')this.selectGraphNode(event);this._drag=null;},
      selectGraphNode(event){const rect=this.$refs.network.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;let nearest=null,distance=22;for(const p of this._graphPositions.values()){const d=Math.hypot(p.x-x,p.y-y);if(d<distance){nearest=p;distance=d;}}if(nearest){this.nodeId=nearest.node.id;this.drawNetwork();}},
      canvas(ref,height) {const canvas=this.$refs[ref];if(!canvas||!canvas.clientWidth)return null;const width=canvas.clientWidth;const ratio=Math.min(window.devicePixelRatio||1,2);canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);ctx.clearRect(0,0,width,height);return {ctx,width,height};},
      drawAll(){this.drawNetwork();this.drawTensor();this.drawLoss();this.drawSolution();},
      drawNetwork() {
        const surface=this.canvas('network',330);if(!surface)return;
        const {ctx,width,height}=surface, nodes=this.graphVisual.nodes, layerIds=[...new Set(nodes.map(n=>n.layer))].sort((a,b)=>a-b);
        const positions=new Map();const span=Math.min(width*.78,550);
        layerIds.forEach((layer,l)=>{
          const group=nodes.filter(n=>n.layer===layer);
          group.forEach((n,j)=>{
            const x=layerIds.length===1?0:(l/(layerIds.length-1)-.5)*span;
            let y=(j-(group.length-1)/2)*Math.min(43,220/Math.max(1,group.length-1)),z=0;
            if(this.dimension==='3d'){y=(Math.floor(j/2)-(Math.ceil(group.length/2)-1)/2)*48;z=(j%2-.5)*65;}
            let px=x,py=y,depth=z;
            if(this.dimension==='3d'){const rx=x*Math.cos(this.yaw)+z*Math.sin(this.yaw);const rz=-x*Math.sin(this.yaw)+z*Math.cos(this.yaw);py=y*Math.cos(this.pitch)-rz*Math.sin(this.pitch);depth=y*Math.sin(this.pitch)+rz*Math.cos(this.pitch);const perspective=650/(650+depth);px=rx*perspective;py*=perspective;}
            positions.set(n.id,{x:width/2+px,y:height/2+py,depth,node:n});
          });
        });
        this._graphPositions=positions;
        for(const edge of this.graphVisual.edges){const a=positions.get(edge.source),b=positions.get(edge.target);if(!a||!b)continue;ctx.strokeStyle=edge.color;ctx.lineWidth=edge.width;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();}
        [...positions.values()].sort((a,b)=>b.depth-a.depth).forEach(p=>{const chosen=p.node.id===this.nodeId;ctx.beginPath();ctx.arc(p.x,p.y,p.node.radius,0,Math.PI*2);ctx.fillStyle=p.node.fill;ctx.fill();ctx.strokeStyle='#a39ac1';ctx.lineWidth=.8;ctx.stroke();if(chosen){ctx.beginPath();ctx.arc(p.x,p.y,p.node.radius+4,0,Math.PI*2);ctx.strokeStyle='#4e3eb4';ctx.lineWidth=2;ctx.stroke();}});
        const selected=positions.get(this.nodeId);
        if(selected){const text=(this.graphVisual.mode==='change'?'Δ ':'')+this.number(selected.node.displayValue);ctx.font='12px "Microsoft YaHei",sans-serif';const boxWidth=ctx.measureText(text).width+12,x=Math.max(4,Math.min(width-boxWidth-4,selected.x-boxWidth/2)),y=Math.min(height-25,selected.y+selected.node.radius+10);ctx.fillStyle='rgba(255,255,255,.95)';ctx.fillRect(x,y,boxWidth,21);ctx.fillStyle='#26334a';ctx.textAlign='center';ctx.fillText(text,x+boxWidth/2,y+15);}
        ctx.font='12px "Microsoft YaHei",sans-serif';ctx.fillStyle='#627089';ctx.textAlign='center';
        layerIds.forEach((layer,l)=>{const x=layerIds.length===1?width/2:width/2+(l/(layerIds.length-1)-.5)*span;if(this.dimension==='2d')ctx.fillText(this.graph.layerLabels?.[layer] || (l===0?'输入':l===layerIds.length-1?'输出':'层 '+l),x,26);});
        if(this.dimension==='3d'){ctx.textAlign='left';ctx.fillText('三维结构布局 · 拖动旋转',14,24);}
      },
      drawTensor() {
        this._tensorPositions=[];
        const surface=this.canvas('tensor',180);if(!surface)return;const {ctx,width,height}=surface,visual=this.tensorVisual;
        if(!visual.cells.length){ctx.fillStyle='#627089';ctx.font='12px sans-serif';ctx.fillText('尚无该项计算记录',10,30);return;}
        const {columns,rows}=visual,gap=3;
        const size=Math.max(1,Math.min(visual.cells.length<=16?60:26,(width-16)/columns-gap,(height-12)/rows-gap));
        const x0=(width-(size+gap)*columns)/2,y0=(height-(size+gap)*rows)/2;
        visual.cells.forEach(cell=>{
          const x=x0+cell.index%columns*(size+gap),y=y0+Math.floor(cell.index/columns)*(size+gap);
          this._tensorPositions.push({index:cell.index,x,y,width:size,height:size});
          ctx.fillStyle=cell.fill;ctx.fillRect(x,y,size,size);
          if(cell.index===this.tensorCellIndex){ctx.strokeStyle='#4e3eb4';ctx.lineWidth=2;ctx.strokeRect(x-1,y-1,size+2,size+2);}
          // 小矩阵保留四位小数；极小非零值使用科学计数，明细提供更多有效位。
          if(size>=40&&visual.cells.length<=16){ctx.fillStyle='#26334a';ctx.font='11px sans-serif';ctx.textAlign='center';ctx.fillText(this.number(cell.displayValue),x+size/2,y+size/2+4,size-4);}
        });
      },
      drawSolution() {
        const curves=this.observation.curves;if(!curves?.length)return;
        const surface=this.canvas('solution',220);if(!surface)return;
        const {ctx,width,height}=surface;const all=curves.flatMap(c=>c.points);if(!all.length)return;
        const xmin=Math.min(...all.map(p=>p.x)),xmax=Math.max(...all.map(p=>p.x));const ymin=Math.min(0,...all.map(p=>p.y)),ymax=Math.max(.01,...all.map(p=>p.y));const left=50,right=width-25,top=20,bottom=height-30;
        const px=x=>left+(right-left)*(x-xmin)/(xmax-xmin||1),py=y=>bottom-(bottom-top)*(y-ymin)/(ymax-ymin||1);
        ctx.font='11px sans-serif';ctx.strokeStyle='#e8ebf2';ctx.fillStyle='#627089';ctx.textAlign='right';
        for(let i=0;i<4;i++){const y=ymin+(ymax-ymin)*i/3;ctx.beginPath();ctx.moveTo(left,py(y));ctx.lineTo(right,py(y));ctx.stroke();ctx.fillText(y.toFixed(2),left-6,py(y)+4);}
        curves.forEach((curve,i)=>{ctx.strokeStyle=i===0?'#6957d9':'#208b89';ctx.lineWidth=2;ctx.setLineDash(i===0?[]:[5,4]);ctx.beginPath();curve.points.forEach((p,j)=>j?ctx.lineTo(px(p.x),py(p.y)):ctx.moveTo(px(p.x),py(p.y)));ctx.stroke();});ctx.setLineDash([]);
        ctx.textAlign='left';ctx.fillText(xmin.toFixed(2),left,height-10);ctx.textAlign='right';ctx.fillText(xmax.toFixed(2),right,height-10);
      },
      drawLoss() {
        const surface=this.canvas('loss',170);if(!surface)return;const {ctx,width,height}=surface;const left=51,right=width-16,top=15,bottom=height-25;const max=Math.max(.00001,...this.history.flatMap(h=>[h.train,h.validation]))*1.08;const step=Math.max(1,this.train.step||0);
        ctx.font='11px sans-serif';ctx.textAlign='right';ctx.fillStyle='#627089';ctx.strokeStyle='#edf0f5';
        for(let i=0;i<4;i++){const y=top+(bottom-top)*i/3;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.fillText((max*(1-i/3)).toPrecision(2),left-7,y+4);}
        for(const [key,color] of [['train','#6957d9'],['validation','#208b89']]){ctx.beginPath();this.history.forEach((h,i)=>{const x=left+(right-left)*h.step/step,y=bottom-(bottom-top)*h[key]/max;i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();if(this.history.length===1){ctx.beginPath();ctx.arc(left,bottom-(bottom-top)*this.history[0][key]/max,3,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();}}
        ctx.fillStyle='#627089';ctx.textAlign='left';ctx.fillText('0',left,height-7);ctx.textAlign='right';ctx.fillText(String(this.train.step||0),right,height-7);
      }
    }
  });
})();
