(function () {
  'use strict';
  // 回放只读取已经完成的一次更新记录，播放阶段不调用训练器。
  Vue.component('training-update-replay', {
    props: {record:{type:Object,default:null},running:{type:Boolean,default:false}},
    data() {return {phase:0,parameterIndex:0,playing:false,titles:['训练输入','前向与损失','反向梯度','裁剪与更新','更新结果']};},
    computed: {
      parameter() {return this.record?.parameters?.[this.parameterIndex] || null;},
      batchLabel() {return this.record?.sampleIndices?.map(index=>'#'+(index+1)).join('、') || '—';}
    },
    watch: {
      record() {this.stop();this.phase=0;this.parameterIndex=0;},
      running(value) {if(value)this.stop();}
    },
    beforeDestroy() {this.stop();},
    methods: {
      format(value) {return Number.isFinite(value)?value===0?'0':Math.abs(value)<.001?value.toExponential(6):Number(value.toPrecision(8)).toString():'—';},
      stop() {this.playing=false;clearTimeout(this._timer);},
      setPhase(value) {this.stop();this.phase=Math.max(0,Math.min(4,Number(value)||0));},
      next() {this.setPhase(this.phase+1);},
      previous() {this.setPhase(this.phase-1);},
      play() {
        if(this.running||!this.record)return;
        if(this.playing){this.stop();return;}
        if(this.phase===4)this.phase=0;
        this.playing=true;
        const tick=()=>{if(!this.playing)return;if(this.phase>=4){this.stop();return;}this.phase++;this._timer=setTimeout(tick,1400);};
        this._timer=setTimeout(tick,1400);
      }
    },
    template: `<section class="panel mw-update-replay" aria-label="一次真实更新回放">
      <div class="panel-heading"><h2>一次真实更新回放</h2><span class="subtle">回放不增加训练次数</span></div>
      <div class="mw-replay-body" v-if="record">
        <p class="mw-help">{{record.modelName}} · 参数状态 {{record.fromStep}} → {{record.toStep}} · {{record.optimizer}}<br>本次更新使用训练样本 {{batchLabel}}；下方前向观察来自样本 #{{record.observation.sampleIndex+1}}。</p>
        <p v-if="running" class="mw-help">连续训练会替换最新记录；先暂停训练，再逐步核验这一次更新。</p>
        <div class="mw-replay-steps" role="group" aria-label="计算记录步骤"><button v-for="(title,index) in titles" :key="title" type="button" :disabled="running" :aria-pressed="phase===index" @click="setPhase(index)"><span>{{index+1}}</span>{{title}}</button></div>
        <div class="mw-replay-controls"><button class="button" type="button" :disabled="running||phase===0" @click="previous">上一步计算</button><button class="button" type="button" :disabled="running" @click="play">{{playing?'暂停回放':'播放计算记录'}}</button><button class="button" type="button" :disabled="running||phase===4" @click="next">下一步计算</button><label class="mw-field">回放阶段<input type="range" aria-label="回放阶段" min="0" max="4" step="1" :value="phase" :disabled="running" @input="setPhase($event.target.value)"></label></div>
        <p class="mw-replay-current" data-testid="update-replay-phase">{{phase+1}} / 5 · {{titles[phase]}}</p>
        <div v-if="phase===0" class="mw-replay-explanation"><p>训练器使用上述整个批次计算平均损失和梯度。切换观察样本只改变解释画面，不会指定训练器只训练这一张图或这一段序列。</p><details><summary>查看观察样本 #{{record.observation.sampleIndex+1}} 的原始输入（{{record.observation.before.input.length}} 个数）</summary><code>{{record.observation.before.input.map(format).join(', ')}}</code></details></div>
        <div v-if="phase===1" class="mw-replay-explanation"><p>在更新前的参数状态 {{record.fromStep}} 上完成前向计算。</p><p>实际训练批次平均损失：<b data-testid="update-replay-loss">{{format(record.batchLossBefore)}}</b></p><p>观察样本预测：{{format(record.observation.before.prediction)}}；目标：{{format(record.observation.before.target)}}。这一个样本的预测不等于整个批次的平均损失。</p></div>
        <label class="mw-field" v-if="phase>=2">查看更新参数<select aria-label="查看更新参数" v-model.number="parameterIndex" :disabled="running"><option v-for="(parameter,index) in record.parameters" :key="index" :value="index">{{parameter.label || '参数 '+(index+1)}}</option></select></label>
        <div v-if="phase===2&&parameter" class="mw-replay-explanation"><p>反向传播对训练批次的平均损失求导；这里显示参数状态 {{record.fromStep}} 的梯度。</p><p><code>g = ∂L批次 / ∂θ</code> = <b data-testid="update-replay-gradient">{{format(parameter.gradient)}}</b></p><p>梯度表示损失对参数的局部变化率，与神经元响应的前后差值 Δa 含义不同。</p></div>
        <div v-if="phase===3&&parameter" class="mw-replay-explanation"><p>梯度范数：{{format(record.gradientNorm)}}；裁剪阈值：{{format(record.gradientClip)}}；实际缩放系数：<b data-testid="update-replay-scale">{{format(record.gradientScale)}}</b>。</p><p><code>g使用 = g × 缩放系数</code> = {{format(parameter.appliedGradient)}}</p><p><code>θ新 = θ旧 − 学习率 × g使用</code></p><p>{{format(parameter.before)}} − {{format(record.learningRate)}} × ({{format(parameter.appliedGradient)}}) = {{format(parameter.after)}}</p></div>
        <div v-if="phase===4&&parameter" class="mw-replay-explanation"><p>参数旧值：<b data-testid="update-replay-before">{{format(parameter.before)}}</b> → 新值：<b data-testid="update-replay-after">{{format(parameter.after)}}</b></p><p>固定观察样本 #{{record.observation.sampleIndex+1}}，预测由 {{format(record.observation.before.prediction)}} 变为 {{format(record.observation.after.prediction)}}。</p><p>以上数据来自已经完成的第 {{record.toStep}} 次更新。播放、拖动或切换参数均不修改当前模型；一次更新不保证所有样本的误差同时下降。</p></div>
      </div>
      <p v-else class="mw-help mw-replay-body">点击“单次更新”后，这里展示本次训练批次、平均损失、真实梯度、裁剪与参数更新。恢复存档后不会伪造过去的计算记录。</p>
    </section>`
  });
})();
