/* Public learning views. Controllers stay outside Vue's reactive data graph. */
(function (root) {
  'use strict';
  var Vue = root.Vue;
  if (!Vue) throw new Error('learning-views.js requires Vue 2.');

  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function number(value) {
    if (!Number.isFinite(value)) return '—';
    if (value !== 0 && (Math.abs(value) < 0.001 || Math.abs(value) >= 10000)) return value.toExponential(3);
    return value.toFixed(4);
  }
  var DATASETS = [
    { key: 'circle', label: '环形分类' }, { key: 'xor', label: '异或分类' },
    { key: 'spiral', label: '螺旋分类' }, { key: 'regression', label: '连续函数回归' },
    { key: 'outliers', label: '含离群点回归' }, { key: 'cfd', label: '平行板流动代理' }
  ];
  function isClassification(dataset) { return ['circle', 'xor', 'spiral'].indexOf(dataset) >= 0; }
  function baseConfig() { return { dataset: 'circle', hidden: [4, 3], activation: 'tanh', learningRate: 0.08, loss: 'bce', seed: 42 }; }
  function exposureKey(plan) { return [plan.baseConfig.dataset, plan.seed, plan.splitInfo.dataVersion, plan.splitInfo.splitVersion].join(':'); }
  function exposureCount(plan) {
    try { var map = JSON.parse(root.localStorage.getItem('jianwei-test-exposure') || '{}'); var count = map[exposureKey(plan)]; return Number.isInteger(count) && count > 0 ? count : 0; }
    catch (_) { return 0; }
  }
  function recordExposure(plan) {
    try {
      var map = JSON.parse(root.localStorage.getItem('jianwei-test-exposure') || '{}');
      if (!map || typeof map !== 'object' || Array.isArray(map)) map = {};
      var key = exposureKey(plan);
      map[key] = exposureCount(plan) + 1;
      root.localStorage.setItem('jianwei-test-exposure', JSON.stringify(map));
      return true;
    } catch (_) { return false; }
  }
  function preserveExposure(plan, count) {
    if (!count) return true;
    try {
      var map = JSON.parse(root.localStorage.getItem('jianwei-test-exposure') || '{}');
      if (!map || typeof map !== 'object' || Array.isArray(map)) map = {};
      map[exposureKey(plan)] = Math.max(exposureCount(plan), count);
      root.localStorage.setItem('jianwei-test-exposure', JSON.stringify(map));
      return true;
    } catch (_) { return false; }
  }
  function checkedHistory(history, report) {
    if (!Array.isArray(history) || !history.length || history.length > 500) throw new Error('对照曲线记录不完整或超出数量限制。');
    var keys = report.commonMetrics.map(function (metric) { return metric.key; });
    var previous = -1;
    history.forEach(function (point) {
      if (!point || !Number.isInteger(point.step) || point.step <= previous || point.step > report.step) throw new Error('对照曲线步数无效。');
      previous = point.step;
      ['left', 'right'].forEach(function (side) {
        var scores = point[side];
        if (!scores || Object.keys(scores).length !== keys.length || keys.some(function (key) { return !Number.isFinite(scores[key]) || scores[key] < 0 || (key === 'valAccuracy' && scores[key] > 1); })) throw new Error('对照曲线包含无效指标。');
      });
    });
    var last = history[history.length - 1];
    if (history[0].step !== 0 || last.step !== report.step || ['left', 'right'].some(function (side) { return keys.some(function (key) { return last[side][key] !== report[side].scores[key]; }); })) throw new Error('对照曲线与当前模型不一致。');
    return copy(history);
  }

  Vue.component('case-library', {
    data: function () { return { cases: root.ExperimentSuite ? root.ExperimentSuite.cases : [], category: '全部', expanded: '' }; },
    computed: {
      categories: function () { return ['全部'].concat(this.cases.map(function (item) { return item.category; }).filter(function (item, index, all) { return all.indexOf(item) === index; })); },
      visibleCases: function () { var category = this.category; return this.cases.filter(function (item) { return category === '全部' || item.category === category; }); }
    },
    methods: {
      launch: function (item) { this.$emit('launch', item); },
      toggle: function (id) { this.expanded = this.expanded === id ? '' : id; }
    },
    template: `
      <section class="learning-view case-library" aria-label="公开学习案例">
        <div class="lv-intro"><div><span class="lv-eyebrow">EXPLORE · QUESTION · VERIFY</span><h2>带着一个问题，开始一次实验</h2><p>每个案例给出起始条件、观察重点和结论边界。先预测，再操作，再检查真实数值。</p></div><span class="lv-count">{{ cases.length }} 个开放案例</span></div>
        <div class="lv-filters" role="group" aria-label="按案例类型筛选"><button v-for="item in categories" :key="item" type="button" :class="{active:category===item}" :aria-pressed="category===item" @click="category=item">{{ item }}</button></div>
        <div class="lv-case-grid">
          <article v-for="(item,index) in visibleCases" :key="item.id" class="lv-case panel">
            <div class="lv-case-top"><span class="lv-case-number">{{ String(index+1).padStart(2,'0') }}</span><span class="lv-pill">{{ item.category }}</span></div>
            <h3>{{ item.title }}</h3><p class="lv-copy">{{ item.summary }}</p><p class="lv-question">{{ item.question }}</p>
            <div class="lv-case-actions"><button type="button" class="button primary" @click="launch(item)">打开案例 <span aria-hidden="true">↗</span></button><button type="button" class="lv-text-button" :aria-expanded="expanded===item.id" :aria-controls="'case-detail-'+item.id" @click="toggle(item.id)">{{ expanded===item.id?'收起说明':'操作与边界' }}</button></div>
            <div v-if="expanded===item.id" :id="'case-detail-'+item.id" class="lv-case-detail"><ol><li v-for="step in item.steps" :key="step">{{ step }}</li></ol><p><strong>观察：</strong>{{ item.observe }}</p><p class="lv-boundary"><strong>适用边界：</strong>{{ item.boundary }}</p></div>
          </article>
        </div><p v-if="!cases.length" class="lv-message" role="status">案例模块尚未加载，请检查 ExperimentSuite 脚本。</p>
      </section>`
  });

  Vue.component('comparison-lab', {
    props: { initial: { type: Object, default: null } },
    // No model, facade, or controller is made reactive (they contain read-only getters).
    data: function () { return { report: null, history: [] }; },
    created: function () {
      Object.defineProperty(this, '_comparison', { value: null, writable: true, configurable: true });
      Object.defineProperty(this, '_comparisonTimer', { value: null, writable: true, configurable: true });
      this.rebuild(this.initial);
    },
    beforeDestroy: function () { this.pause(); },
    watch: { initial: { deep: true, handler: function (value) { this.rebuild(value); } } },
    computed: {
      datasets: function () { return DATASETS; },
      frozen: function () { return !!this.report && this.report.status === 'finalized'; },
      task: function () { return this.report && this.report.plan ? this.report.plan.task : ''; },
      factorValues: function () {
        if (!this.report || !this.report.plan) return [];
        if (this.report.factor === 'activation') return [{ value: 'tanh', label: 'Tanh' }, { value: 'relu', label: 'ReLU' }, { value: 'sigmoid', label: 'Sigmoid' }];
        if (this.report.factor === 'loss') return [{ value: 'mse', label: 'MSE' }, { value: 'mae', label: 'MAE' }];
        return [0.005, 0.02, 0.05, 0.08, 0.2, 0.5].map(function (value) { return { value: value, label: String(value) }; });
      },
      curve: function () {
        if (!this.report || !this.history.length) return { left: '', right: '', minimum: 0, maximum: 1 };
        var metric = this.report.chartMetric;
        var values = [];
        this.history.forEach(function (point) { values.push(point.left[metric], point.right[metric]); });
        var minimum = Math.min.apply(null, values), maximum = Math.max.apply(null, values);
        if (maximum - minimum < 1e-8) { minimum = Math.max(0, minimum - 0.05); maximum += 0.05; }
        else { var padding = (maximum - minimum) * 0.12; minimum = Math.max(0, minimum - padding); maximum += padding; }
        var step = Math.max(1, this.report.step);
        function makePath(side) { return this.history.map(function (point, index) { return (index ? 'L' : 'M') + (42 + point.step / step * 500).toFixed(2) + ' ' + (178 - (point[side][metric] - minimum) / (maximum - minimum) * 145).toFixed(2); }).join(' '); }
        return { left: makePath.call(this, 'left'), right: makePath.call(this, 'right'), minimum: minimum, maximum: maximum };
      },
      finalMetrics: function () {
        if (!this.frozen || !this.report.finalEvaluation) return [];
        var result = this.report.finalEvaluation.test;
        return this.task === 'classification' ? [{ label: '测试准确率', value: (result.accuracy * 100).toFixed(2) + '%' }, { label: '测试 BCE', value: number(result.loss) }] : [{ label: '测试 MAE', value: number(result.mae) }, { label: '测试 RMSE', value: number(result.rmse) }];
      }
    },
    methods: {
      format: number,
      score: function (side, metric) { var value = side.scores[metric.key]; return metric.key === 'valAccuracy' ? (value * 100).toFixed(2) + '%' : number(value); },
      options: function () { return { baseConfig: copy(this.report.plan.baseConfig), factor: this.report.factor, leftValue: this.report.left.value, rightValue: this.report.right.value }; },
      exportCloudSnapshot: function () {
        if (!this._comparison || !this.report || !this.report.plan) throw new Error('当前没有可以保存的对照实验。');
        return {
          format: 'jianwei-comparison', formatVersion: 1, engineVersion: root.NeuroEngine.version,
          controller: this._comparison.exportState(), history: copy(this.history),
          selectedSide: this.report.selectedSide || '', metric: this.report.chartMetric,
          testExposureCount: Math.max(this.report.testExposureCount || 0, exposureCount(this.report.plan), this.frozen ? 1 : 0)
        };
      },
      restoreCloudSnapshot: function (snapshot) {
        if (!snapshot || snapshot.format !== 'jianwei-comparison' || snapshot.formatVersion !== 1 || snapshot.engineVersion !== root.NeuroEngine.version) throw new Error('对照存档格式或版本不兼容。');
        // Construct and validate everything before pausing or replacing the active comparison.
        var controller = root.ExperimentSuite.restoreComparison(snapshot.controller);
        var result = controller.report();
        var history = checkedHistory(snapshot.history, result);
        var selectedSide = snapshot.selectedSide === undefined ? '' : snapshot.selectedSide;
        var metric = snapshot.metric === undefined ? result.commonMetrics[0].key : snapshot.metric;
        var count = snapshot.testExposureCount === undefined ? 0 : snapshot.testExposureCount;
        if (['', 'left', 'right'].indexOf(selectedSide) < 0 || result.commonMetrics.every(function (item) { return item.key !== metric; }) || !Number.isSafeInteger(count) || count < 0) throw new Error('对照界面状态无效。');
        if (result.status === 'finalized' && selectedSide !== result.selection.side) throw new Error('对照选择与已冻结模型不一致。');
        result.running = false; result.selectedSide = selectedSide; result.chartMetric = metric; result.error = '';
        result.testExposureCount = Math.max(count, exposureCount(result.plan), result.status === 'finalized' ? 1 : 0);
        result.message = result.status === 'finalized' ? '已恢复冻结对照；终评结果来自保存的缓存，没有重新读取测试集。' : '已恢复对照存档；训练保持暂停。';
        this.pause();
        this._comparison = controller; this.history = history; this.report = result;
        if (!preserveExposure(result.plan, result.testExposureCount)) this.report.message += ' 浏览器未能保存测试查看记录；重新开始同一划分也不能视为独立盲测。';
        return true;
      },
      rebuild: function (preset) {
        this.pause();
        var options = preset ? copy(preset) : { baseConfig: baseConfig(), factor: 'activation', leftValue: 'tanh', rightValue: 'relu' };
        try {
          if (!root.ExperimentSuite) throw new Error('请先加载 ExperimentSuite。');
          var controller = root.ExperimentSuite.createComparison(options);
          this._comparison = controller;
          this.history = [];
          var result = controller.report();
          result.running = false; result.selectedSide = ''; result.message = ''; result.error = '';
          result.testExposureCount = exposureCount(result.plan);
          result.chartMetric = result.commonMetrics[0].key;
          this.report = result;
          this.record();
        } catch (error) {
          if (this.report) { this.report.error = error.message; this.report.running = false; }
          else this.report = { error: error.message, running: false };
        }
      },
      refresh: function () {
        var previous = this.report;
        var result = this._comparison.report();
        result.running = previous.running; result.selectedSide = previous.selectedSide;
        result.chartMetric = previous.chartMetric; result.message = previous.message; result.error = '';
        result.testExposureCount = previous.testExposureCount;
        this.report = result;
        this.record();
      },
      record: function () {
        var record = { step: this.report.step, left: copy(this.report.left.scores), right: copy(this.report.right.scores) };
        if (this.history.length && this.history[this.history.length - 1].step === record.step) this.history.splice(this.history.length - 1, 1, record);
        else this.history.push(record);
        if (this.history.length > 500) this.history.splice(1, 1);
      },
      pause: function () { clearTimeout(this._comparisonTimer); this._comparisonTimer = null; if (this.report) this.report.running = false; },
      advance: function (count) {
        if (!this._comparison || this.frozen) return;
        try {
          var remaining = this.report.maxSteps - this.report.step;
          if (remaining <= 0) { this.pause(); this.report.message = '已达到同步训练预算，请依据验证结果选择或新建实验。'; return; }
          this._comparison.step(Math.min(count, remaining));
          this.refresh();
          if (this.report.step >= this.report.maxSteps) this.pause();
        } catch (error) { this.pause(); this.report.error = error.message; }
      },
      singleStep: function () { this.pause(); this.advance(1); },
      toggleRun: function () {
        if (this.report.running) { this.pause(); return; }
        if (this.frozen) return;
        this.report.running = true;
        var self = this;
        function tick() { if (!self.report.running) return; self.advance(5); if (self.report.running) self._comparisonTimer = setTimeout(tick, 70); }
        tick();
      },
      reset: function () { this.rebuild(this.options()); },
      change: function (field, value) {
        var options = this.options();
        var notice = '';
        if (field === 'factor') {
          options.factor = value;
          if (value === 'activation') { options.leftValue = 'tanh'; options.rightValue = 'relu'; }
          else if (value === 'learningRate') { options.leftValue = 0.02; options.rightValue = 0.2; }
          else { options.leftValue = 'mse'; options.rightValue = 'mae'; if (isClassification(options.baseConfig.dataset)) { options.baseConfig.dataset = 'outliers'; notice = '损失比较已切换为回归任务；共同使用线性输出、验证 MAE 与 RMSE。'; } }
        } else if (field === 'leftValue' || field === 'rightValue') options[field] = options.factor === 'learningRate' ? Number(value) : value;
        else if (field === 'hidden') options.baseConfig.hidden = value.split(',').map(Number);
        else options.baseConfig[field] = field === 'seed' || field === 'learningRate' ? Number(value) : value;
        if (field === 'dataset' && isClassification(options.baseConfig.dataset) && options.factor === 'loss') {
          options.factor = 'activation'; options.leftValue = 'tanh'; options.rightValue = 'relu';
          notice = '分类任务固定使用二元交叉熵 BCE；已将比较条件切换为 Tanh 与 ReLU。MSE / MAE 损失比较仅用于回归。';
        }
        options.baseConfig.loss = isClassification(options.baseConfig.dataset) ? 'bce' : options.factor === 'loss' ? 'mse' : (['mse', 'mae'].indexOf(options.baseConfig.loss) >= 0 ? options.baseConfig.loss : 'mse');
        this.rebuild(options);
        if (notice && this.report.plan) this.report.message = notice;
      },
      choose: function (side) { if (!this.frozen) { this.pause(); this.report.selectedSide = side; } },
      finalize: function () {
        if (!this.report.selectedSide || this.frozen) return;
        this.pause();
        try {
          this.report.testExposureCount = exposureCount(this.report.plan);
          this._comparison.finalize(this.report.selectedSide);
          if (!recordExposure(this.report.plan)) this.report.message = '浏览器未能记录测试集查看次数；重新开始相同划分也不能视为新的独立盲测。';
          this.refresh();
        }
        catch (error) { this.report.error = error.message; }
      }
    },
    template: `
      <section class="learning-view comparison-lab" aria-label="受控对照实验">
        <div class="lv-intro"><div><span class="lv-eyebrow">ONE FACTOR · TWO TRAJECTORIES</span><h2>改变一个条件，同时观察两条轨迹</h2><p>用共同的验证指标比较，再明确选择一侧。测试集只在选择锁定后评价一次。</p></div><span class="lv-pill">{{ frozen?'本轮已冻结':'固定条件配对实验' }}</span></div>
        <p v-if="report && report.error" class="lv-message lv-error" role="alert">{{ report.error }}</p>
        <template v-if="report && report.plan">
          <fieldset class="lv-comparison-controls panel" :disabled="frozen"><legend>实验条件 · 修改后从第 0 步重建</legend><div class="lv-form-grid">
            <label>数据集<select :value="report.plan.baseConfig.dataset" @change="change('dataset',$event.target.value)"><option v-for="dataset in datasets" :key="dataset.key" :value="dataset.key">{{ dataset.label }}</option></select></label>
            <label>唯一改变的条件<select :value="report.factor" @change="change('factor',$event.target.value)"><option value="activation">激活函数</option><option value="learningRate">学习率</option><option value="loss">回归损失函数</option></select></label>
            <label>左侧 A<select :value="report.left.value" @change="change('leftValue',$event.target.value)"><option v-for="item in factorValues" :key="String(item.value)" :value="item.value" :disabled="item.value===report.right.value">{{ item.label }}{{ item.value===report.right.value?'（与 B 相同）':'' }}</option></select></label>
            <label>右侧 B<select :value="report.right.value" @change="change('rightValue',$event.target.value)"><option v-for="item in factorValues" :key="String(item.value)" :value="item.value" :disabled="item.value===report.left.value">{{ item.label }}{{ item.value===report.left.value?'（与 A 相同）':'' }}</option></select></label>
            <label>共享隐藏层<select :value="report.plan.baseConfig.hidden.join(',')" @change="change('hidden',$event.target.value)"><option value="3">3</option><option value="4,3">4 → 3</option><option value="6,4">6 → 4</option><option value="8,8">8 → 8</option><option v-if="!['3','4,3','6,4','8,8'].includes(report.plan.baseConfig.hidden.join(','))" :value="report.plan.baseConfig.hidden.join(',')">{{ report.plan.baseConfig.hidden.join(' → ') || '无隐藏层' }}</option></select></label>
            <label>共享随机种子<input type="number" min="0" max="4294967295" step="1" :value="report.plan.seed" @change="change('seed',$event.target.value)"></label>
          </div></fieldset>
          <div class="lv-fixed"><strong>已固定</strong><span v-for="condition in report.plan.fixedConditions" :key="condition">✓ {{ condition }}</span><span>输出：{{ task==='regression'?'Linear · 连续值':'Sigmoid · 类别概率' }}</span></div>
          <div class="lv-runbar panel"><div class="lv-run-actions"><button class="button primary" type="button" :disabled="frozen || report.step>=report.maxSteps" @click="toggleRun">{{ report.running?'暂停两侧':'同步运行' }}</button><button class="button" type="button" :disabled="frozen || report.step>=report.maxSteps" @click="singleStep">同步单步</button><button class="button" type="button" @click="reset">{{ frozen?'新建同条件实验':'重置两侧' }}</button></div><span class="lv-step">共享更新步 <b>{{ report.step }}</b> / {{ report.maxSteps }}</span></div>
          <p v-if="report.message" class="lv-message" role="status">{{ report.message }}</p>
          <div class="lv-side-grid"><article v-for="side in ['left','right']" :key="side" class="panel lv-side" :class="side"><div class="lv-side-heading"><span class="lv-side-mark">{{ side==='left'?'A':'B' }}</span><div><h3>{{ report[side].label }}</h3><p>{{ report.plan.factorLabel }}</p></div><span class="lv-pill">{{ report[side].config.loss.toUpperCase() }}</span></div><dl class="lv-score-list"><div v-for="metric in report.commonMetrics" :key="metric.key"><dt>{{ metric.label }} <small>{{ metric.direction==='higher'?'越高越好':'越低越好' }}</small></dt><dd>{{ score(report[side],metric) }}</dd></div></dl><div class="lv-train-loss"><span>本侧训练 {{ report[side].config.loss.toUpperCase() }}</span><b>{{ format(report[side].metrics.train.loss) }}</b></div><p class="lv-mini">{{ report.factor==='loss'?'损失定义不同，原始训练损失不跨侧排名。':'训练损失用于观察拟合；选择使用验证集。' }}</p></article></div>
          <article class="panel lv-chart-card"><div class="lv-card-heading"><h3>共同验证指标随步数变化</h3><label class="lv-chart-select"><span class="sr-only">选择验证曲线指标</span><select v-model="report.chartMetric"><option v-for="metric in report.commonMetrics" :key="metric.key" :value="metric.key">{{ metric.label }}</option></select></label></div><svg class="lv-validation-chart" viewBox="0 0 570 215" role="img" aria-label="左右两侧的验证指标训练曲线"><path d="M42 30V178H542 M42 104H542 M42 30H542" class="lv-chart-grid"/><text x="2" y="35">{{ format(curve.maximum) }}</text><text x="2" y="181">{{ format(curve.minimum) }}</text><text x="42" y="202">0</text><text x="500" y="202">{{ report.step }} 步</text><path :d="curve.left" class="lv-curve-left"/><path :d="curve.right" class="lv-curve-right"/></svg><div class="lv-legend"><span><i class="lv-line-left"></i>A · {{ report.left.label }}</span><span><i class="lv-line-right"></i>B · {{ report.right.label }}</span><span>曲线记录共同的验证指标</span></div></article>
          <p v-if="report.testExposureCount>0" class="lv-message lv-exposure-warning" role="status">同一数据划分的测试结果此前已被查看 {{ report.testExposureCount }} 次，不能将本轮测试当作未见数据上的独立评估。修改配置或重新开始不会消除已有信息。</p>
          <article class="panel lv-final-card"><div><span class="lv-eyebrow">VALIDATE → SELECT → TEST ONCE</span><h3>{{ frozen?'所选模型的最终测试':'先依据验证结果明确选择' }}</h3><p>{{ frozen?'两侧训练与配置已冻结。下面仅展示所选一侧的测试结果。':report.testExposureCount>0?'本轮尚未再次测试，但此划分已被查看。选择一侧后可执行一次本轮终评；不能称为独立盲测。':'测试集当前封存。选择一侧后，才可执行最终测试；系统不会用测试集挑选赢家。' }}</p></div><div v-if="!frozen" class="lv-final-controls"><div class="lv-choice-group" role="group" aria-label="依据验证结果选择模型"><button type="button" :aria-pressed="report.selectedSide==='left'" :class="{active:report.selectedSide==='left'}" @click="choose('left')">选择 A</button><button type="button" :aria-pressed="report.selectedSide==='right'" :class="{active:report.selectedSide==='right'}" @click="choose('right')">选择 B</button></div><button type="button" class="button primary" :disabled="!report.selectedSide" @click="finalize">锁定所选一侧并测试一次</button></div><div v-else class="lv-final-result"><strong>已选择 {{ report.selection.side==='left'?'A':'B' }} · 第 {{ report.finalEvaluation.step }} 步</strong><dl><div v-for="metric in finalMetrics" :key="metric.label"><dt>{{ metric.label }}</dt><dd>{{ metric.value }}</dd></div></dl></div></article>
          <p class="lv-boundary lv-footnote">{{ report.boundary }} 重新开始同一随机种子仍会使用相同数据，不能视为新的独立盲测。</p>
        </template>
      </section>`
  });

  Vue.component('cfd-flow', {
    data: function () {
      var dataset = root.CFDFlow ? root.CFDFlow.generateDataset({ seed: 42 }) : null;
      return {
        metadata: dataset ? dataset.metadata : null,
        groupIndex: 6,
        stages: [
          { title: '定义物理工况', detail: '固定几何与流体，改变压力梯度 G。' },
          { title: '数值求解并生成数据', detail: '中心差分离散，Thomas 算法解三对角方程。' },
          { title: '按工况划分数据', detail: '整组保留，避免相邻节点跨集合泄漏。' },
          { title: '仅用训练集更新', detail: 'MLP 学习位置、压力梯度到速度的映射。' },
          { title: '验证集观察与选择', detail: '比较共同 MAE / RMSE，先决定配置。' },
          { title: '锁定后测试一次', detail: '报告未见工况误差，同时保留物理边界。' }
        ]
      };
    },
    computed: {
      previewGroups: function () { return this.metadata ? this.metadata.groups.filter(function (item) { return item.split !== 'test'; }) : []; },
      group: function () { return this.previewGroups[this.groupIndex] || null; },
      profile: function () { return this.group ? root.CFDFlow.solveProfile({ gradient: this.group.gradient, nodes: 21 }) : null; },
      points: function () {
        if (!this.profile) return [];
        var scale = this.metadata.scales.Uref;
        return this.profile.positions.map(function (position, index) { return { x: 54 + this.profile.velocity[index] / scale / 2.1 * 430, y: 201 - position / this.profile.H * 166 }; }, this);
      },
      analyticPath: function () {
        if (!this.profile) return '';
        var scale = this.metadata.scales.Uref;
        return this.profile.positions.map(function (position, index) { return (index ? 'L' : 'M') + (54 + this.profile.analytic[index] / scale / 2.1 * 430).toFixed(2) + ' ' + (201 - position / this.profile.H * 166).toFixed(2); }, this).join(' ');
      }
    },
    methods: {
      format: number,
      splitName: function (name) { return { train: '训练', validation: '验证', test: '测试' }[name]; },
      launch: function () { this.$emit('launch', { dataset: 'cfd', hidden: [6, 4], activation: 'tanh', learningRate: 0.05, loss: 'mse', seed: 42 }); },
      compare: function () { this.$emit('compare', { baseConfig: { dataset: 'cfd', hidden: [6, 4], activation: 'tanh', learningRate: 0.05, loss: 'mse', seed: 42 }, factor: 'loss', leftValue: 'mse', rightValue: 'mae' }); }
    },
    template: `
      <section class="learning-view cfd-flow" aria-label="流动代理模型完整流程"><template v-if="metadata">
        <div class="lv-intro"><div><span class="lv-eyebrow">PHYSICS → DATA → SURROGATE</span><h2>从一个可核验的流动问题，到神经网络代理</h2><p>先看数据怎样生成，再进入训练。网络预测的是给定工况下的速度，物理方程提供独立参考。</p></div><span class="lv-pill">真实数值解 · 小型回归</span></div>
        <div class="lv-source-note"><strong>数据来源</strong><span>{{ metadata.source }}</span></div>
        <div class="lv-flow-grid"><article v-for="(stage,index) in stages" :key="stage.title" class="panel lv-flow-step"><span>{{ String(index+1).padStart(2,'0') }}</span><h3>{{ stage.title }}</h3><p>{{ stage.detail }}</p></article></div>
        <div class="lv-cfd-grid"><article class="panel lv-physics-card"><div class="lv-card-heading"><h3>平行板稳态层流</h3><span class="lv-pill">充分发展 · 牛顿流体</span></div><div class="lv-equation">μ u″(y) = −G<br><small>G = −dp/dx，u(0) = u(H) = 0</small></div><p class="lv-copy">固定平行壁面、不可压、层流、恒定黏度，忽略重力与入口效应。仅求解充分发展区的简化一维速度剖面。</p><dl class="lv-physical-values"><div><dt>板间距 H</dt><dd>0.02 m</dd></div><div><dt>动力黏度 μ</dt><dd>0.01 Pa·s</dd></div><div><dt>密度 ρ</dt><dd>1000 kg/m³</dd></div><div><dt>参考压力梯度 Gref</dt><dd>1 Pa/m</dd></div></dl><p class="lv-mini">本稳态充分发展方程中密度消去；这不表示其他流动问题不依赖密度。</p></article>
        <article class="panel lv-profile-card"><div class="lv-card-heading"><h3>数值剖面与解析参考</h3><label><span class="sr-only">选择压力梯度工况</span><select v-model.number="groupIndex"><option v-for="(item,index) in previewGroups" :key="item.id" :value="index">G = {{ item.gradient.toFixed(3) }} Pa/m · {{ splitName(item.split) }}组</option></select></label></div><svg class="lv-profile-chart" viewBox="0 0 520 240" role="img" aria-label="所选压力梯度下的数值速度剖面和解析参考"><path d="M54 35V201H485 M54 118H485 M54 35H485" class="lv-chart-grid"/><text x="16" y="39">η=1</text><text x="16" y="122">0</text><text x="10" y="204">η=−1</text><text x="54" y="225">0</text><text x="420" y="225">u / Uref</text><path :d="analyticPath" class="lv-analytic-line"/><circle v-for="(point,index) in points" :key="index" :cx="point.x" :cy="point.y" r="2.5" class="lv-numerical-point"/></svg><div class="lv-legend"><span><i class="lv-dot-left"></i>中心差分数值解</span><span><i class="lv-line-right"></i>解析参考</span></div><p class="lv-mini">解析参考 u = Gy(H−y)/(2μ)。该二次函数在均匀中心差分上几乎精确，两个剖面重合是预期结果。开发预览仅展示训练与验证工况；测试工况剖面不在此展示。物理公式公开，这属于评估流程约定，并非数据安全隔离。</p></article></div>
        <article class="panel lv-data-card"><div class="lv-card-heading"><h3>输入、输出与独立工况划分</h3><span class="lv-pill">seed {{ metadata.seed }}</span></div><div class="lv-scaling-grid"><div><strong>输入 1 · 无量纲位置</strong><code>η = 2y/H − 1</code><span>从下壁面 −1 到上壁面 +1</span></div><div><strong>输入 2 · 压力梯度</strong><code>q = (G/Gref − 1.25) / 0.75</code><span>12 个工况，G/Gref ∈ [0.5, 2]</span></div><div><strong>输出 · 无量纲速度</strong><code>u* = u / Uref</code><span>Uref = Gref H²/(8μ) = 0.005 m/s</span></div></div><p class="lv-mini">全部尺度事先由物理定义，不用全数据拟合归一化参数。每工况 21 个节点，包含两个壁面。</p><div class="lv-split-grid"><div><strong>{{ metadata.counts.train }}</strong><span>训练样本 · 8 组</span><small>只在这里计算参数更新梯度</small></div><div><strong>{{ metadata.counts.validation }}</strong><span>验证样本 · 2 组</span><small>用于观察训练与选择配置</small></div><div><strong>{{ metadata.counts.test }}</strong><span>测试样本 · 2 组</span><small>选择锁定后只评价一次</small></div></div><p class="lv-copy">同一工况的全部节点属于同一集合。测试评价反映固定几何与物性、给定压力梯度范围内的留出工况表现，不代表分布外可靠性。</p></article>
        <article class="panel lv-verification-card"><div><span class="lv-eyebrow">NUMERICAL VERIFICATION</span><h3>已核验计算，不等于已获实验验证</h3><p>{{ metadata.validation.note }}</p></div><dl class="lv-verification-values"><div><dt>最大方程残差</dt><dd>{{ format(metadata.validation.maxResidual) }} <small>Pa/m</small></dd></div><div><dt>最大解析误差</dt><dd>{{ format(metadata.validation.maxError) }} <small>m/s</small></dd></div><div><dt>最大壁面误差</dt><dd>{{ format(metadata.validation.maxBoundaryError) }} <small>m/s</small></dd></div></dl></article>
        <div class="lv-cfd-actions"><button type="button" class="button primary" @click="launch">进入流动代理训练 <span aria-hidden="true">↗</span></button><button type="button" class="button" @click="compare">比较 MSE 与 MAE</button></div>
        <details class="panel lv-sources"><summary>数据版本、参考来源与适用边界</summary><p class="lv-mini">{{ metadata.dataVersion }} · {{ metadata.splitVersion }}</p><ul><li v-for="source in metadata.sources" :key="source.url"><a :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.title }} <span aria-hidden="true">↗</span></a></li></ul><p v-for="limitation in metadata.limitations" :key="limitation" class="lv-boundary">{{ limitation }}</p></details>
      </template><p v-else class="lv-message" role="alert">CFD 数据模块尚未加载，请检查 CFDFlow 脚本。</p></section>`
  });
})(typeof window !== 'undefined' ? window : globalThis);
