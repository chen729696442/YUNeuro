'use strict';

// 用真实批次、局部公式和参数记录核验解释界面；回放、选格及切换模式都不能再次训练。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';
const close = (actual, expected, label) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)),
  label + '：实际 ' + actual + '，期望 ' + expected
);
const precise = value => value === 0 ? '0' : Math.abs(value) < .001 ? value.toExponential(6) : Number(value.toPrecision(8)).toString();
const sorted = values => values.slice().sort((a, b) => a - b);

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const scope = page.locator('.mw-workbench');
  const explorer = scope.locator('.cnn-explorer');
  let checks = 0;
  const pass = label => { checks++; console.log('通过：' + label); };
  const ready = () => page.waitForFunction(() => {
    const c = document.querySelector('.mw-workbench')?.__vue__;
    return c?.activeId && !c.busy && !c.computing;
  });
  const state = () => scope.evaluate(element => {
    const c = element.__vue__;
    return JSON.parse(JSON.stringify({
      model: c.activeId, sampleIndex: c.sampleIndex, sample: c.observation.sample,
      step: c.train.step, frozen: c.frozen, running: c.running, checkpoint: c._session.checkpoint(),
      graph: c.graph, graphMode: c.graphMode, graphVisual: c.graphVisual,
      tensorMode: c.tensorMode, tensorVisual: c.tensorVisual,
      trainingContext: c._session.trainingContext(), trainingScope: c.trainingScope,
      trace: c._session.lastUpdateTrace?.() || null, replay: c.replayRecord,
      explanation: c.observation.explanation, count: c.info.splitInfo.train
    }));
  });
  const selectModel = async model => {
    await scope.getByLabel('选择训练模型', { exact: true }).selectOption(model);
    await ready();
    assert.equal((await state()).model, model);
  };
  const update = async () => {
    const step = (await state()).step;
    await scope.getByRole('button', { name: '单次更新', exact: true }).click();
    await page.waitForFunction(step => {
      const c = document.querySelector('.mw-workbench').__vue__;
      return c.train.step === step + 1 && !c.computing;
    }, step);
    return state();
  };
  const graphLabels = () => scope.evaluate(element => {
    const c = element.__vue__, context = c.$refs.network.getContext('2d'), original = context.fillText, labels = [];
    context.fillText = function (text, ...args) { labels.push(String(text)); return original.call(this, text, ...args); };
    try { c.drawNetwork(); } finally { context.fillText = original; }
    return labels;
  });
  const cnnState = () => explorer.evaluate(element => {
    const c = element.__vue__;
    const highlighted = kind => Array.from(element.querySelectorAll('[data-testid^="cnn-' + kind + '-cell-"].is-source'), cell => Number(cell.getAttribute('data-testid').split('-').pop()));
    return JSON.parse(JSON.stringify({
      channelIndex: c.channelIndex, convIndex: c.convIndex, poolIndex: c.poolIndex,
      inputSourceIndices: c.inputSourceIndices, convolutionTerms: c.convolutionTerms,
      convolutionSum: c.convolutionSum, poolSourceIndices: c.poolSourceIndices,
      poolValues: c.poolValues, poolMean: c.poolMean, probabilities: c.probabilities,
      highlightedInputs: highlighted('input'), highlightedFeatures: highlighted('feature')
    }));
  });
  const downloadFile = async () => {
    const pending = page.waitForEvent('download');
    await scope.getByRole('button', { name: '导出 JSON', exact: true }).click();
    const chunks = [];
    for await (const chunk of await (await pending).createReadStream()) chunks.push(chunk);
    return Buffer.concat(chunks);
  };
  const replayComponentState = () => scope.getByLabel('回放阶段', { exact: true }).evaluate(element => {
    for (let parent = element; parent; parent = parent.parentElement) {
      const c = parent.__vue__;
      if (c && typeof c.setPhase === 'function' && typeof c.play === 'function') {
        return { phase: c.phase, parameterIndex: c.parameterIndex, playing: c.playing };
      }
    }
    throw new Error('回放控件没有对应的 Vue 状态。');
  });
  const setPhase = async phase => {
    const control = scope.getByLabel('回放阶段', { exact: true });
    await control.focus();
    await control.press('Home');
    for (let i = 0; i < phase; i++) await control.press('ArrowRight');
    assert.equal((await replayComponentState()).phase, phase);
  };

  try {
    await page.goto(base + '/#models', { waitUntil: 'networkidle' });
    await ready();

    for (const model of ['mlp', 'cnn', 'lstm', 'transformer', 'pinn']) {
      await selectModel(model);
      await scope.getByLabel('观察训练样本', { exact: true }).selectOption(String((await state()).count - 1));
      await scope.getByRole('button', { name: '二维', exact: true }).click();
      await scope.getByLabel('计算图观察方式', { exact: true }).selectOption('change');
      await scope.getByLabel('张量观察方式', { exact: true }).selectOption('change');
      const before = await state();
      assert.equal(before.graphVisual.mode, 'response', model + ' 无基线时实际显示响应');
      assert.equal(before.tensorVisual.mode, 'response');
      assert.match(await scope.getByTestId('graph-effective-mode').textContent(), /当前值/);
      assert.match(await scope.getByTestId('tensor-effective-mode').textContent(), /当前值/);
      assert.deepEqual(before.trainingScope, before.trainingContext, model + ' 可见批次状态使用真实训练器上下文');
      const nextScopeText = await scope.getByTestId('training-next-scope').textContent();
      assert.ok(nextScopeText.trim());
      if (before.trainingContext.kind === 'batch') {
        for (const index of before.trainingContext.next.indices) assert.ok(nextScopeText.includes('#' + (index + 1)), '可见下次批次包含真实样本编号');
      } else assert.ok(nextScopeText.includes(String(before.count)), '全量训练范围显示实际数量');
      assert.ok((await scope.getByTestId('observation-scope').textContent()).includes('#' + (before.sampleIndex + 1)));
      assert.ok((await scope.locator('.mw-axis-note').textContent()).includes(before.graph.axisNote), '语义轴说明实际呈现在界面');
      const labels = await graphLabels();
      for (const label of Object.values(before.graph.layerLabels)) assert.ok(labels.includes(label), model + ' 画布使用插件声明的语义阶段：' + label);
      if (model === 'lstm') {
        for (let t = 1; t <= 6; t++) assert.ok(labels.includes('t=' + t));
        assert.match(before.graph.axisNote, /时间步/);
        assert.ok(!labels.includes('层 1'), 'LSTM 时间展开不误标为堆叠网络层');
      }
      const after = await update();
      assert.deepEqual(after.trainingContext.last.indices, before.trainingContext.next.indices, model + ' 更新使用真实的上一批次');
      assert.equal(after.trainingContext.last.count, before.trainingContext.next.count);
      assert.equal(after.trainingContext.last.parameterStep, before.step);
      assert.equal(after.sampleIndex, before.sampleIndex, model + ' 训练不会替换观察对象');
      assert.deepEqual(after.sample.input, before.sample.input);
      assert.match(await scope.getByTestId('graph-effective-mode').textContent(), /更新差值/);
      assert.match(await scope.getByTestId('tensor-effective-mode').textContent(), /更新差值/);
      const lastScopeText = await scope.getByTestId('training-last-scope').textContent();
      assert.ok(lastScopeText.trim());
      if (after.trainingContext.kind === 'batch') {
        for (const index of after.trainingContext.last.indices) assert.ok(lastScopeText.includes('#' + (index + 1)), '可见上次批次包含真实样本编号');
      }
      if (['cnn', 'lstm', 'transformer'].includes(model)) {
        assert.equal(after.trainingContext.kind, 'batch');
        assert.equal(after.trainingContext.last.count, 4);
        assert.ok(!after.trainingContext.last.indices.includes(after.sampleIndex), model + ' 观察样本可以不在本次训练批次中');
        assert.equal(after.replay.observation.sampleIndex, after.sampleIndex);
        assert.deepEqual(after.replay.sampleIndices, after.trainingContext.last.indices);
      } else {
        assert.equal(after.replay, null, model + ' 没有真实参数记录时不构造回放');
        assert.equal(after.trainingContext.last.count, before.count);
        if (model === 'pinn') assert.equal(after.trainingContext.last.boundaryCount, 2);
      }
      pass(model + ' 语义阶段、有效观察模式及训练范围与观察样本分别对应真实状态');
    }

    await selectModel('cnn');
    const cnn = await state();
    // 登记一个只读元数据视图，核验新增解释类型不需要修改工作台或重算模型。
    await scope.evaluate(element => {
      const c = element.__vue__;
      Vue.component('readonly-metadata-view-check', {
        props: { observation: Object, sampleIndex: Number, step: Number, running: Boolean, busy: Boolean },
        render(create) {
          return create('section', { attrs: { 'data-testid': 'registered-metadata-view' } }, [
            create('span', { attrs: { 'data-testid': 'registered-view-sample' } }, String(this.sampleIndex)),
            create('span', { attrs: { 'data-testid': 'registered-view-step' } }, String(this.step)),
            create('span', { attrs: { 'data-testid': 'registered-view-input-count' } }, String(this.observation.sample.input.length))
          ]);
        }
      });
      window.YUNModelViews['readonly-metadata-check'] = 'readonly-metadata-view-check';
      c.observation = { ...c.observation, explanation: { ...c.observation.explanation, kind: 'readonly-metadata-check' } };
    });
    await scope.getByTestId('registered-metadata-view').waitFor();
    assert.equal(await explorer.count(), 0, '新的解释类型通过登记切换到自己的视图');
    assert.equal((await scope.getByTestId('registered-view-sample').textContent()).trim(), String(cnn.sampleIndex));
    assert.equal((await scope.getByTestId('registered-view-step').textContent()).trim(), String(cnn.step));
    assert.equal((await scope.getByTestId('registered-view-input-count').textContent()).trim(), String(cnn.sample.input.length));
    assert.equal(await scope.getByTestId('registered-metadata-view').evaluate(element => {
      const root = document.querySelector('.mw-workbench').__vue__, view = element.__vue__;
      return view.observation === root.observation && view.running === root.running && view.busy === root.busy;
    }), true, '新视图收到原观察对象和运行状态');
    assert.deepEqual((await state()).checkpoint, cnn.checkpoint, '解释视图登记及切换不改变参数');
    await scope.evaluate(element => {
      const c = element.__vue__;
      c.observation = c._session.observe(c.sampleIndex);
      delete window.YUNModelViews['readonly-metadata-check'];
      delete Vue.options.components['readonly-metadata-view-check'];
    });
    await explorer.waitFor();
    assert.equal(await scope.getByTestId('registered-metadata-view').count(), 0);
    assert.deepEqual((await state()).checkpoint, cnn.checkpoint);
    pass('新解释视图按类型登记后收到原始观察及元数据，切换和恢复不影响训练');
    const source = cnn.explanation;
    assert.equal(source.kind, 'cnn-local');
    assert.deepEqual(source.input, cnn.sample.input);
    assert.equal(await explorer.getByTestId('cnn-input-cell-0').count(), 1);
    assert.equal(await explorer.locator('[data-testid^="cnn-input-cell-"]').count(), 64);
    assert.equal(await explorer.locator('[data-testid^="cnn-kernel-cell-"]').count(), 9);
    assert.equal(await explorer.locator('[data-testid^="cnn-feature-cell-"]').count(), 36);
    assert.equal(await explorer.locator('[data-testid^="cnn-pool-cell-"]').count(), 9);
    for (let channelIndex = 0; channelIndex < source.channels.length; channelIndex++) {
      await explorer.getByRole('combobox').selectOption(String(channelIndex));
      const channel = source.channels[channelIndex];
      for (let index = 0; index < 36; index++) {
        await explorer.getByTestId('cnn-feature-cell-' + index).click();
        const current = await cnnState();
        const row = Math.floor(index / 6), column = index % 6;
        const inputIndices = Array.from({ length: 9 }, (_, i) => (row + Math.floor(i / 3)) * 8 + column + i % 3);
        assert.equal(current.channelIndex, channelIndex);
        assert.equal(current.convIndex, index);
        assert.deepEqual(current.inputSourceIndices, inputIndices);
        assert.deepEqual(sorted(current.highlightedInputs), sorted(inputIndices), '卷积来源的9个图像格子真实突出显示');
        let sum = 0;
        for (let i = 0; i < 9; i++) {
          const term = current.convolutionTerms[i];
          assert.equal(term.inputIndex, inputIndices[i]);
          close(term.input, source.input[inputIndices[i]], '卷积项输入');
          close(term.weight, channel.kernel[i], '卷积项核参数');
          close(term.product, source.input[inputIndices[i]] * channel.kernel[i], '卷积乘积');
          sum += source.input[inputIndices[i]] * channel.kernel[i];
        }
        close(current.convolutionSum, sum, '真实卷积加权和');
        close(channel.preactivation[index], sum + channel.bias, '加偏置后的卷积值');
        close(channel.activation[index], Math.tanh(sum + channel.bias), 'Tanh 非线性');
        for (const [id, value] of [
          ['cnn-conv-sum', sum], ['cnn-conv-bias', channel.bias],
          ['cnn-conv-preactivation', channel.preactivation[index]], ['cnn-conv-output', channel.activation[index]]
        ]) assert.equal((await explorer.getByTestId(id).textContent()).trim(), precise(value), '界面公式显示真实计算值');
      }
      pass('CNN 通道 ' + (channelIndex + 1) + ' 的全部36个卷积位置关联9个真实输入及核参数');
      for (let index = 0; index < 9; index++) {
        await explorer.getByTestId('cnn-pool-cell-' + index).click();
        const current = await cnnState();
        const topLeft = Math.floor(index / 3) * 12 + index % 3 * 2;
        const sources = [topLeft, topLeft + 1, topLeft + 6, topLeft + 7];
        const values = sources.map(source => channel.activation[source]);
        assert.equal(current.poolIndex, index);
        assert.deepEqual(current.poolSourceIndices, sources);
        assert.deepEqual(sorted(current.highlightedFeatures), sorted(sources), '池化来源的4个特征格子真实突出显示');
        assert.deepEqual(current.poolValues, values);
        close(current.poolMean, values.reduce((sum, value) => sum + value, 0) / 4, '池化公式的均值');
        close(current.poolMean, channel.pooled[index], '池化公式与真实前向结果一致');
        assert.equal((await explorer.getByTestId('cnn-pool-output').textContent()).trim(), precise(channel.pooled[index]));
      }
      pass('CNN 通道 ' + (channelIndex + 1) + ' 的全部9个池化格子能从4个来源独立复核');
    }
    assert.deepEqual((await state()).checkpoint, cnn.checkpoint, '全部局部公式操作仅查看，不执行训练');
    pass('CNN 同屏局部计算的通道及格子选择不改变模型参数');

    const probabilities = (await cnnState()).probabilities;
    assert.deepEqual(source.readout.pooled, source.channels.flatMap(channel => channel.pooled));
    const readoutLogit = source.readout.pooled.reduce((sum, value, index) => sum + value * source.readout.weights[index], source.readout.bias);
    close(source.readout.logit, readoutLogit, '所有通道展平后的线性读出');
    close(source.readout.probability, 1 / (1 + Math.exp(-readoutLogit)), 'Sigmoid 的竖线概率');
    close(probabilities[0].value, 1 - source.readout.probability, '横线概率');
    close(probabilities[1].value, source.readout.probability, '竖线概率');
    for (let index = 0; index < 2; index++) assert.equal((await explorer.getByTestId('cnn-probability-' + index).textContent()).trim(), (probabilities[index].value * 100).toFixed(2) + '%');
    assert.equal((await explorer.getByTestId('cnn-target-class').textContent()).trim(), source.readout.target === 1 ? '竖线' : '横线');
    assert.equal((await explorer.getByTestId('cnn-predicted-class').textContent()).trim(), source.readout.probability >= .5 ? '竖线' : '横线');
    pass('CNN 分类概率和类别语义与真实线性读出、Sigmoid及目标编码一致');

    const recorded = await update();
    const trace = recorded.trace;
    assert.equal(trace.fromStep, cnn.step);
    assert.equal(trace.toStep, recorded.step);
    assert.deepEqual(trace.sampleIndices, recorded.trainingContext.last.indices);
    assert.deepEqual(recorded.replay.observation.before.input, recorded.sample.input);
    assert.deepEqual(recorded.replay.observation.after.input, recorded.sample.input);
    for (const parameter of trace.parameters) {
      close(parameter.appliedGradient, parameter.gradient * trace.gradientScale, '回放实际应用的裁剪梯度');
      close(parameter.after, parameter.before - trace.learningRate * parameter.appliedGradient, '回放参数更新公式');
    }
    const beforeReplay = recorded.checkpoint;
    for (let phase = 0; phase <= 4; phase++) {
      await setPhase(phase);
      assert.ok((await scope.getByTestId('update-replay-phase').textContent()).trim());
      if (phase === 1) assert.equal((await scope.getByTestId('update-replay-loss').textContent()).trim(), precise(trace.batchLossBefore));
      if (phase === 2) assert.equal((await scope.getByTestId('update-replay-gradient').textContent()).trim(), precise(trace.parameters[0].gradient));
      if (phase === 3) assert.equal((await scope.getByTestId('update-replay-scale').textContent()).trim(), precise(trace.gradientScale));
      if (phase === 4) {
        assert.equal((await scope.getByTestId('update-replay-before').textContent()).trim(), precise(trace.parameters[0].before));
        assert.equal((await scope.getByTestId('update-replay-after').textContent()).trim(), precise(trace.parameters[0].after));
      }
      assert.deepEqual((await state()).checkpoint, beforeReplay, '浏览计算阶段不会执行第二次更新');
    }
    await scope.getByRole('button', { name: '上一步计算', exact: true }).click();
    assert.equal((await replayComponentState()).phase, 3);
    await scope.getByRole('button', { name: '下一步计算', exact: true }).click();
    assert.equal((await replayComponentState()).phase, 4);
    await scope.getByLabel('查看更新参数', { exact: true }).selectOption(String(trace.parameters.length - 1));
    assert.equal((await replayComponentState()).parameterIndex, trace.parameters.length - 1);
    assert.equal((await scope.getByTestId('update-replay-before').textContent()).trim(), precise(trace.parameters.at(-1).before));
    assert.equal((await scope.getByTestId('update-replay-after').textContent()).trim(), precise(trace.parameters.at(-1).after));
    assert.deepEqual((await state()).checkpoint, beforeReplay);
    pass('一次更新记录的批次、梯度及参数公式真实，阶段及参数切换不会再训练');

    await setPhase(0);
    await scope.getByRole('button', { name: '播放计算记录', exact: true }).click();
    await page.waitForFunction(() => Number(document.querySelector('[aria-label="回放阶段"]').value) > 0);
    await scope.getByRole('button', { name: '暂停回放', exact: true }).click();
    const replayPaused = await replayComponentState();
    await page.waitForTimeout(650);
    assert.deepEqual(await replayComponentState(), replayPaused, '暂停后不继续推进阶段');
    assert.deepEqual((await state()).checkpoint, beforeReplay, '播放和暂停回放始终不执行训练');
    pass('自动回放与暂停只改变解释阶段，训练步数和参数保持稳定');

    const file = await downloadFile();
    const exported = JSON.parse(file);
    assert.equal(Object.hasOwn(exported, 'replayRecord'), false, '不持久化旧计算过程');
    await update();
    await scope.locator('input[type=file]').setInputFiles({ name: 'recorded-update.json', mimeType: 'application/json', buffer: file });
    await ready();
    const imported = await state();
    assert.deepEqual(imported.checkpoint, beforeReplay);
    assert.equal(imported.replay, null);
    assert.equal(imported.trace, null);
    await update();
    await scope.getByLabel('观察训练样本', { exact: true }).selectOption('0');
    assert.equal((await state()).replay, null, '换样本后不能继续把旧观察过程当作当前过程');
    await update();
    await selectModel('lstm');
    assert.equal((await state()).replay, null);
    await selectModel('cnn');
    assert.equal((await state()).replay, null);
    assert.equal((await state()).trace, null);
    await update();
    await page.reload({ waitUntil: 'networkidle' });
    await ready();
    await selectModel('cnn');
    assert.equal((await state()).replay, null);
    assert.equal((await state()).trace, null);
    pass('样本、模型、JSON及页面恢复清除旧回放，避免旧过程冒充当前计算');

    await update();
    await scope.getByRole('button', { name: '冻结并最终评估', exact: true }).click();
    await scope.getByRole('button', { name: '确认冻结', exact: true }).click();
    await ready();
    const frozen = await state();
    assert.equal(frozen.frozen, true);
    await setPhase(4);
    await setPhase(0);
    assert.deepEqual((await state()).checkpoint, frozen.checkpoint, '冻结后查看过程不能解冻或再次计算测试集');
    assert.equal(await scope.getByRole('button', { name: '单次更新', exact: true }).isDisabled(), true);
    pass('冻结后可以只读检查已记录过程，保持冻结参数及终评缓存');

    // 旧版响应式检查停在 Transformer；新增 CNN 网格和展开的回放需单独核验。
    for (const width of [1500, 736, 390, 320]) {
      await page.setViewportSize({ width, height: 1100 });
      for (const scale of [100, 150]) {
        await page.evaluate(async scale => {
          window.neuroApp.setFontScale(scale);
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }, scale);
        for (const phase of [0, 3]) {
          await setPhase(phase);
          const overflow = await scope.evaluate(element => {
            const problems = [];
            if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('页面横向溢出');
            for (const control of element.querySelectorAll('button,select,input,canvas')) {
              const rect = control.getBoundingClientRect();
              if (rect.width && (rect.left < -1 || rect.right > innerWidth + 1)) problems.push(control.getAttribute('data-testid') || control.getAttribute('aria-label') || control.textContent.trim());
            }
            return problems;
          });
          assert.deepEqual(overflow, [], width + 'px / ' + scale + '% / 计算阶段 ' + phase);
        }
      }
    }
    pass('CNN 同屏网格及回放输入／参数阶段在手机与150%字号下无横向溢出');

    assert.deepEqual(errors, [], '解释界面无浏览器运行错误');
    console.log('模型解释检查 ' + checks + '/' + checks + ' 通过。');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
