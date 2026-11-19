(function () {
  'use strict';

  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const matrix = (values, length) => Array.isArray(values) && values.length === length && values.every(finite);

  // 此组件只解释同一次前向观察的局部计算，不持有训练器，也不改写样本或参数。
  Vue.component('cnn-local-explorer', {
    props: {
      observation: { type: Object, default: () => ({}) },
      sampleIndex: { type: Number, default: 0 },
      step: { type: Number, default: 0 },
      running: { type: Boolean, default: false },
      busy: { type: Boolean, default: false }
    },
    data() { return { channelIndex: 0, convIndex: 0, poolIndex: 0, inputIndex: 0 }; },
    computed: {
      trace() { return this.observation.explanation || {}; },
      channels() { return Array.isArray(this.trace.channels) ? this.trace.channels : []; },
      channel() { return this.channels[this.channelIndex] || null; },
      ready() {
        const c = this.channel;
        return this.trace.kind === 'cnn-local' && matrix(this.trace.input, 64) && c &&
          matrix(c.kernel, 9) && finite(c.bias) && matrix(c.preactivation, 36) &&
          matrix(c.activation, 36) && matrix(c.pooled, 9);
      },
      inputSourceIndices() {
        const row = Math.floor(this.convIndex / 6), column = this.convIndex % 6;
        return Array.from({ length: 9 }, (_, i) => (row + Math.floor(i / 3)) * 8 + column + i % 3);
      },
      convolutionTerms() {
        if (!this.ready) return [];
        return this.inputSourceIndices.map((inputIndex, index) => ({
          index, kernelIndex: index, inputIndex,
          input: this.trace.input[inputIndex], weight: this.channel.kernel[index],
          product: this.trace.input[inputIndex] * this.channel.kernel[index]
        }));
      },
      convolutionSum() { return this.convolutionTerms.reduce((sum, term) => sum + term.product, 0); },
      poolSourceIndices() {
        const topLeft = Math.floor(this.poolIndex / 3) * 12 + this.poolIndex % 3 * 2;
        return [topLeft, topLeft + 1, topLeft + 6, topLeft + 7];
      },
      poolValues() { return this.ready ? this.poolSourceIndices.map(index => this.channel.activation[index]) : []; },
      poolMean() { return this.ready ? this.channel.pooled[this.poolIndex] : null; },
      selectedKernelIndex() { return this.inputSourceIndices.indexOf(this.inputIndex); },
      probabilities() {
        const probability = this.trace.readout && this.trace.readout.probability;
        return finite(probability) && probability >= 0 && probability <= 1 ? [
          { label: '横线', value: 1 - probability, kind: 'horizontal' },
          { label: '竖线', value: probability, kind: 'vertical' }
        ] : [];
      },
      targetClass() { return this.trace.readout && this.trace.readout.target; },
      predictedClass() { return this.probabilities.length ? Number(this.probabilities[1].value >= .5) : null; },
      correct() { return this.targetClass === this.predictedClass; }
    },
    watch: {
      channels() { this.normalizeSelection(); }
    },
    methods: {
      normalizeSelection() {
        if (this.channelIndex >= this.channels.length || this.channelIndex < 0) this.channelIndex = 0;
        if (!Number.isInteger(this.convIndex) || this.convIndex < 0 || this.convIndex >= 36) this.convIndex = 0;
        if (!Number.isInteger(this.poolIndex) || this.poolIndex < 0 || this.poolIndex >= 9) this.poolIndex = 0;
        if (!Number.isInteger(this.inputIndex) || this.inputIndex < 0 || this.inputIndex >= 64) this.inputIndex = 0;
      },
      selectChannel(value) {
        const index = Number(value);
        if (!this.busy && Number.isInteger(index) && index >= 0 && index < this.channels.length) this.channelIndex = index;
      },
      selectFeature(index) {
        if (this.busy || !Number.isInteger(index) || index < 0 || index >= 36) return;
        this.convIndex = index;
        const row = Math.floor(index / 6), column = index % 6;
        this.poolIndex = Math.floor(row / 2) * 3 + Math.floor(column / 2);
        this.inputIndex = row * 8 + column;
      },
      selectPool(index) {
        if (this.busy || !Number.isInteger(index) || index < 0 || index >= 9) return;
        this.poolIndex = index;
        this.convIndex = Math.floor(index / 3) * 12 + index % 3 * 2;
        this.inputIndex = Math.floor(this.convIndex / 6) * 8 + this.convIndex % 6;
      },
      selectInput(index) {
        if (this.busy || !Number.isInteger(index) || index < 0 || index >= 64) return;
        // 查看感受野内部的某项乘积时保持当前输出位置，避免点击来源像素却改变计算对象。
        if (this.inputSourceIndices.includes(index)) { this.inputIndex = index; return; }
        const row = Math.min(5, Math.floor(index / 8)), column = Math.min(5, index % 8);
        this.selectFeature(row * 6 + column);
        this.inputIndex = index;
      },
      moveGrid(event, kind, index) {
        const columns = { input: 8, feature: 6, pool: 3 }[kind];
        const count = { input: 64, feature: 36, pool: 9 }[kind];
        const shifts = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns, Home: -index, End: count - index - 1 };
        if (!Object.hasOwn(shifts, event.key)) return;
        event.preventDefault();
        const next = Math.max(0, Math.min(count - 1, index + shifts[event.key]));
        if (kind === 'input') this.selectInput(next);
        else if (kind === 'feature') this.selectFeature(next);
        else this.selectPool(next);
        this.$nextTick(() => this.$el.querySelector('[data-testid="cnn-' + kind + '-cell-' + next + '"]')?.focus());
      },
      coordinate(index, columns) { return '第 ' + (Math.floor(index / columns) + 1) + ' 行，第 ' + (index % columns + 1) + ' 列'; },
      precise(value) { return finite(value) ? value === 0 ? '0' : Math.abs(value) < .001 ? value.toExponential(6) : Number(value.toPrecision(8)).toString() : '—'; },
      compact(value, digits) { return finite(value) ? Math.abs(value) > 0 && Math.abs(value) < .001 ? value.toExponential(digits >= 4 ? 1 : 0) : value.toFixed(digits) : '—'; },
      cellStyle(value) {
        const alpha = .08 + .7 * Math.abs(value) / (1 + Math.abs(value));
        return { backgroundColor: value < 0 ? 'rgba(24,133,127,' + alpha + ')' : 'rgba(105,76,211,' + alpha + ')' };
      },
      cellLabel(name, index, columns, value) { return name + '，' + this.coordinate(index, columns) + '，当前值 ' + this.precise(value); }
    },
    template: `<section class="panel cnn-explorer" aria-label="CNN 局部计算联动">
      <div class="panel-heading cnn-heading"><div><h2>从输入区域，看懂一个输出</h2><p>点击特征格子追踪卷积，点击池化格子追踪平均值。</p></div><label class="mw-field cnn-channel">观察通道<select aria-label="CNN 联动通道" :value="channelIndex" @change="selectChannel($event.target.value)" :disabled="busy"><option v-for="(item,index) in channels" :key="index" :value="index">通道 {{index+1}}</option></select></label></div>
      <div class="cnn-content" v-if="ready">
        <div class="cnn-context"><span>观察样本 #{{sampleIndex+1}} · 参数更新 {{step}}</span><strong>当前数值</strong><span>{{running?'随真实训练更新；暂停后可逐格核验。':'视图选择只用于观察，不更新参数。'}}</span></div>
        <div class="cnn-flow">
          <section class="cnn-stage cnn-stage-input"><div class="cnn-stage-title"><h3>输入图像</h3><span>8 × 8 × 1</span></div><div class="cnn-grid cnn-grid-input" role="group" aria-label="输入图像，8 行 8 列"><button v-for="(value,index) in trace.input" :key="index" class="cnn-cell" :class="{'is-source':inputSourceIndices.includes(index),'is-selected':inputIndex===index}" :style="cellStyle(value)" :data-testid="'cnn-input-cell-'+index" :aria-label="cellLabel('输入像素',index,8,value)" :aria-pressed="inputIndex===index" :tabindex="inputIndex===index?0:-1" :title="cellLabel('输入像素',index,8,value)" :disabled="busy" @click="selectInput(index)" @keydown="moveGrid($event,'input',index)"><span>{{compact(value,2)}}</span></button></div><p class="cnn-cell-caption">{{coordinate(inputIndex,8)}}：<b>{{precise(trace.input[inputIndex])}}</b></p><p class="cnn-hint">紫框区域参与当前格子的卷积。</p></section>
          <section class="cnn-stage cnn-stage-kernel"><div class="cnn-stage-title"><h3>共享卷积核</h3><span>3 × 3 · 通道 {{channelIndex+1}}</span></div><div class="cnn-grid cnn-grid-kernel" role="group" aria-label="当前共享卷积核，3 行 3 列"><span v-for="(value,index) in channel.kernel" :key="index" class="cnn-cell cnn-kernel-cell" :class="{'is-selected':selectedKernelIndex===index}" :style="cellStyle(value)" :data-testid="'cnn-kernel-cell-'+index" :title="cellLabel('卷积核参数',index,3,value)">{{compact(value,3)}}</span></div><p class="cnn-cell-caption">偏置 b：<b>{{precise(channel.bias)}}</b></p><p class="cnn-hint">同一通道的每个空间位置共用这组参数。</p></section>
          <section class="cnn-stage cnn-stage-feature"><div class="cnn-stage-title"><h3>Tanh 后特征图</h3><span>6 × 6 · 通道 {{channelIndex+1}}</span></div><div class="cnn-grid cnn-grid-feature" role="group" aria-label="Tanh 后特征图，6 行 6 列"><button v-for="(value,index) in channel.activation" :key="index" class="cnn-cell" :class="{'is-source':poolSourceIndices.includes(index),'is-selected':convIndex===index}" :style="cellStyle(value)" :data-testid="'cnn-feature-cell-'+index" :aria-label="cellLabel('特征值',index,6,value)" :aria-pressed="convIndex===index" :tabindex="convIndex===index?0:-1" :title="cellLabel('特征值',index,6,value)" :disabled="busy" @click="selectFeature(index)" @keydown="moveGrid($event,'feature',index)"><span>{{compact(value,3)}}</span></button></div><p class="cnn-cell-caption">{{coordinate(convIndex,6)}}：<b>{{precise(channel.activation[convIndex])}}</b></p><p class="cnn-hint">青框四格是当前池化格子的来源。</p></section>
          <section class="cnn-stage cnn-stage-pool"><div class="cnn-stage-title"><h3>平均池化结果</h3><span>3 × 3 · 窗口 2 × 2，步长 2</span></div><div class="cnn-grid cnn-grid-pool" role="group" aria-label="平均池化结果，3 行 3 列"><button v-for="(value,index) in channel.pooled" :key="index" class="cnn-cell" :class="{'is-selected':poolIndex===index}" :style="cellStyle(value)" :data-testid="'cnn-pool-cell-'+index" :aria-label="cellLabel('池化值',index,3,value)" :aria-pressed="poolIndex===index" :tabindex="poolIndex===index?0:-1" :title="cellLabel('池化值',index,3,value)" :disabled="busy" @click="selectPool(index)" @keydown="moveGrid($event,'pool',index)"><span>{{compact(value,4)}}</span></button></div><p class="cnn-cell-caption">{{coordinate(poolIndex,3)}}：<b>{{precise(poolMean)}}</b></p><p class="cnn-hint">固定平均运算；池化层没有可训练参数。</p></section>
        </div>
        <p class="cnn-legend"><span>紫框：当前选择／卷积来源</span><span>青框：池化来源</span><span>填色表示当前值的正负与幅度，非梯度或变化量。</span></p>
        <div class="cnn-calculations">
          <section class="cnn-calculation"><div class="cnn-calculation-heading"><h3>这个特征值怎么算出来？</h3><span>{{coordinate(convIndex,6)}}</span></div><details class="cnn-products"><summary>展开九项乘积</summary><div class="cnn-terms" role="list" aria-label="卷积的九项乘积"><div v-for="term in convolutionTerms" :key="term.index" class="cnn-term" :class="{'is-active':term.inputIndex===inputIndex}" role="listitem"><span>输入 [{{Math.floor(term.inputIndex/8)+1}}, {{term.inputIndex%8+1}}] × 核 [{{Math.floor(term.kernelIndex/3)+1}}, {{term.kernelIndex%3+1}}]</span><code>{{precise(term.input)}} × {{precise(term.weight)}} = {{precise(term.product)}}</code></div></div></details><div class="cnn-formula"><p>九项乘积之和 = <b data-testid="cnn-conv-sum">{{precise(convolutionSum)}}</b></p><p>z = 求和 + 偏置 <b data-testid="cnn-conv-bias">{{precise(channel.bias)}}</b> = <b data-testid="cnn-conv-preactivation">{{precise(channel.preactivation[convIndex])}}</b></p><p>a = Tanh(z) = <b data-testid="cnn-conv-output">{{precise(channel.activation[convIndex])}}</b></p></div></section>
          <section class="cnn-calculation cnn-pooling-calculation"><div class="cnn-calculation-heading"><h3>这个池化值来自哪四格？</h3><span>{{coordinate(poolIndex,3)}}</span></div><div class="cnn-pool-values"><span v-for="(value,index) in poolValues" :key="index"><small>特征 [{{Math.floor(poolSourceIndices[index]/6)+1}}, {{poolSourceIndices[index]%6+1}}]</small><b>{{precise(value)}}</b></span></div><div class="cnn-formula cnn-pool-formula"><p>p = ({{poolValues.map(precise).join(' + ')}}) ÷ 4</p><p>= <b data-testid="cnn-pool-output">{{precise(poolMean)}}</b></p></div><p class="cnn-explanation">6 × 6 被完整划分为九个无重叠区域，平均池化将它压缩为 3 × 3。整体均值保持不变，局部空间分布仍会随特征值变化。</p><p class="cnn-explanation">网格数字是概览，完整计算使用原始精度；公式中的数值经过显示舍入，手算末位可能略有差异。</p></section>
        </div>
        <section class="cnn-prediction" v-if="probabilities.length" aria-label="CNN 分类结果"><div><h3>最终分类</h3><p>各通道的 3 × 3 池化结果展平为 {{channels.length*9}} 个数，经线性读出与 Sigmoid 得到竖线概率。</p><p>目标：<b data-testid="cnn-target-class">{{targetClass===1?'竖线':'横线'}}</b> · 按 0.5 阈值预测：<b data-testid="cnn-predicted-class">{{predictedClass===1?'竖线':'横线'}}</b> · <strong>{{correct?'当前样本预测正确':'当前样本预测错误'}}</strong></p><small>这是当前观察样本的结果，不代表验证集整体表现。</small></div><div class="cnn-probabilities"><div v-for="(item,index) in probabilities" :key="item.label" class="cnn-probability"><span>{{item.label}}</span><div class="cnn-probability-track" :aria-label="item.label+'概率 '+(item.value*100).toFixed(2)+'%'" role="img"><i :class="item.kind" :style="{width:(item.value*100)+'%'}"></i></div><b :data-testid="'cnn-probability-'+index">{{(item.value*100).toFixed(2)}}%</b></div></div></section>
      </div><p v-else class="cnn-unavailable">当前没有完整的局部计算记录。选择 CNN 训练样本后可观察其真实前向计算。</p>
    </section>`
  });
  // 模型视图按观察类型登记；新增解释器无需修改公共工作台或已有模型算法。
  window.YUNModelViews=window.YUNModelViews || {};
  window.YUNModelViews['cnn-local']='cnn-local-explorer';
})();
