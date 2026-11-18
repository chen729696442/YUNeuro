'use strict';

// 检查样本选择对应真实输入，且只改变观察对象；重配与存档不能静默重置观察编号。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const base = process.env.UI_BASE_URL || 'http://127.0.0.1:5173';
const clone = value => JSON.parse(JSON.stringify(value));
const near = (actual, expected, label) => assert.ok(
  Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), label
);

function checkInput(state, label) {
  const values = state.sample.input;
  const nodes = new Map(state.graph.nodes.map(node => [node.id, node.value]));
  const tensor = name => state.tensors.find(item => item.label === name)?.values;
  if (state.id === 'mlp') {
    values.forEach((value, index) => near(nodes.get('0-' + index), value, label + ' MLP 输入节点'));
  } else if (state.id === 'cnn') {
    assert.deepEqual(tensor('输入图像'), values, label + ' CNN 图像张量');
    near(nodes.get('image'), values.reduce((sum, value) => sum + value, 0) / values.length, label + ' CNN 像素均值');
  } else if (state.id === 'lstm') {
    assert.deepEqual(tensor('输入序列'), values, label + ' LSTM 序列张量');
    // 展开的 LSTM 在每个时间层都有输入，不能只检查 layer=0。
    values.forEach((value, index) => near(nodes.get('x' + index), value, label + ' LSTM 各时间步输入'));
  } else if (state.id === 'transformer') {
    values.forEach((value, index) => near(nodes.get('token' + index), value, label + ' Transformer 各位置输入'));
  } else if (state.id === 'pinn') {
    near(nodes.get('input'), values[0], label + ' PINN 训练坐标');
  }
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const scope = page.locator('.mw-workbench');
  let checks = 0;
  const pass = label => { checks++; console.log('通过：' + label); };
  const ready = () => page.waitForFunction(() => {
    const component = document.querySelector('.mw-workbench')?.__vue__;
    return component?.activeId && !component.busy && !component.computing;
  });
  const state = () => scope.evaluate(element => {
    const c = element.__vue__;
    return JSON.parse(JSON.stringify({
      id: c.activeId, experiment: c.experimentId, index: c.sampleIndex, count: c.info.splitInfo.train,
      step: c.train.step, running: c.running, checkpoint: c._session.checkpoint(),
      sample: c.observation.sample, graph: c.graph, tensors: c.tensors, visual: c.graphVisual,
      view: c.envelope().view, config: c.appliedConfig, error: c.error, message: c.message,
      domIndex: Number(element.querySelector('[aria-label="观察训练样本"]').value),
      status: element.querySelector('.mw-sample-status')?.textContent
    }));
  });
  const selectModel = async id => {
    await scope.getByLabel('选择训练模型', { exact: true }).selectOption(id);
    await ready();
    assert.equal((await state()).id, id);
  };
  const selectSample = async index => {
    await scope.getByLabel('观察训练样本', { exact: true }).selectOption(String(index));
    await page.waitForFunction(index => document.querySelector('.mw-workbench').__vue__.sampleIndex === index, index);
    const current = await state();
    assert.equal(current.domIndex, index, '下拉选择与实际观察编号一致');
    assert.ok(current.status.includes('#' + (index + 1) + ' / ' + current.count), '可见状态显示当前样本及总数');
    checkInput(current, current.id + ' 样本 #' + (index + 1));
    return current;
  };
  const snapshotFile = async () => {
    const downloadEvent = page.waitForEvent('download');
    await scope.getByRole('button', { name: '导出 JSON', exact: true }).click();
    const chunks = [];
    for await (const chunk of await (await downloadEvent).createReadStream()) chunks.push(chunk);
    return Buffer.concat(chunks);
  };

  try {
    await page.goto(base + '/#models', { waitUntil: 'networkidle' });
    await ready();
    const stored = {};

    for (const id of ['mlp', 'cnn', 'lstm', 'transformer', 'pinn']) {
      await selectModel(id);
      const initial = await state();
      const last = initial.count - 1;
      assert.equal(await scope.getByLabel('观察训练样本', { exact: true }).locator('option').count(), initial.count, id + ' 列表开放全部训练样本');
      const first = await selectSample(0);
      assert.equal(await scope.getByRole('button', { name: '上一个样本', exact: true }).isDisabled(), true);
      await scope.getByRole('button', { name: '下一个样本', exact: true }).click();
      assert.equal((await state()).index, 1);
      checkInput(await state(), id + ' 下一样本');
      await scope.getByRole('button', { name: '上一个样本', exact: true }).click();
      assert.equal((await state()).index, 0);
      const final = await selectSample(last);
      assert.equal(await scope.getByRole('button', { name: '下一个样本', exact: true }).isDisabled(), true);
      assert.notDeepEqual(final.sample.input, first.sample.input, id + ' 首尾样本是不同的真实输入');
      assert.deepEqual(final.checkpoint, initial.checkpoint, id + ' 样本观察不改变模型检查点');
      pass(id + ' 首尾样本、上下切换与完整列表对应真实输入');

      await scope.getByRole('button', { name: '单次更新', exact: true }).click();
      await ready();
      const updated = await state();
      assert.equal(updated.step, initial.step + 1);
      assert.equal(updated.visual.changeReady, true);
      const switched = await selectSample(0);
      assert.equal(switched.visual.changeReady, false, id + ' 换样本必须清除更新对照基线');
      assert.deepEqual(switched.checkpoint, updated.checkpoint);
      await selectSample(last);
      await scope.getByRole('button', { name: '三维', exact: true }).click();
      await scope.getByLabel('计算图观察方式', { exact: true }).selectOption('response');
      const beforeReset = await state();
      const file = await snapshotFile();
      assert.equal(JSON.parse(file).view.sampleIndex, last);
      // 改变结构但保留数据定义：应创建新参数，同时保留有效的样本编号及视图。
      const architecture = {
        mlp: ['两层隐藏层宽度', '8'], cnn: ['卷积通道', '4'], lstm: ['隐藏状态维度', '6'],
        transformer: ['模型宽度（双头）', '6'], pinn: ['隐藏神经元数', '12']
      }[id];
      await scope.getByLabel(architecture[0], { exact: true }).selectOption(architecture[1]);
      await scope.getByRole('button', { name: '应用配置并新建实验', exact: true }).click();
      await ready();
      const reset = await state();
      assert.equal(reset.index, last, id + ' 同模型重配保留有效样本编号');
      assert.equal(reset.domIndex, last);
      assert.equal(reset.step, 0, id + ' 重配必须真正重建训练参数');
      assert.notEqual(reset.experiment, beforeReset.experiment);
      assert.equal(reset.view.dimension, '3d');
      assert.equal(reset.view.graphMode, 'response');
      assert.equal(reset.visual.changeReady, false);
      assert.deepEqual(reset.sample.input, beforeReset.sample.input, id + ' 仅改模型结构时样本数据不变');
      checkInput(reset, id + ' 重配后的真实样本');
      pass(id + ' 重新配置保留观察编号与视图，并重建实验和变化基线');

      await scope.locator('input[type=file]').setInputFiles({ name: 'sample-view.json', mimeType: 'application/json', buffer: file });
      await ready();
      const restored = await state();
      assert.equal(restored.index, last, id + ' JSON 恢复包括 24 之后的样本编号');
      assert.deepEqual(restored.checkpoint, beforeReset.checkpoint);
      assert.deepEqual(restored.sample.input, beforeReset.sample.input);
      assert.equal(restored.view.dimension, '3d');
      assert.equal(restored.view.graphMode, 'response');
      checkInput(restored, id + ' 导入恢复');
      for (const bad of ['', '-1', '1.5', String(initial.count), 'NaN']) {
        const previous = await state();
        await scope.evaluate((element, value) => element.__vue__.selectSample(value), bad);
        const rejected = await state();
        assert.equal(rejected.index, previous.index, id + ' 非法样本编号不能留下半切换状态：' + JSON.stringify(bad));
        assert.equal(rejected.domIndex, previous.domIndex);
        assert.deepEqual(rejected.sample, previous.sample);
        assert.deepEqual(rejected.graph, previous.graph);
        assert.deepEqual(rejected.checkpoint, previous.checkpoint);
        assert.ok(rejected.error, id + ' 非法编号提供可见错误');
        await scope.getByRole('button', { name: '关闭错误提示', exact: true }).click();
      }
      pass(id + ' JSON 恢复正确，空值／小数／负数／越界不会破坏观察状态');

      const firstAgain = await selectSample(0);
      await scope.getByRole('button', { name: '开始训练', exact: true }).click();
      await page.waitForFunction(step => {
        const c = document.querySelector('.mw-workbench').__vue__;
        return c.running && c.train.step > step;
      }, firstAgain.step);
      await selectSample(last);
      await scope.getByRole('button', { name: '暂停训练', exact: true }).click();
      await ready();
      const paused = await state();
      assert.equal(paused.running, false);
      assert.equal(paused.index, last, id + ' 训练期间允许更换观察对象');
      checkInput(paused, id + ' 训练期间选定样本');
      await scope.getByRole('button', { name: '保存检查点', exact: true }).click();
      await scope.locator('.mw-message').filter({ hasText: '检查点已保存到当前浏览器' }).waitFor();
      await ready();
      stored[id] = clone(await state());
      pass(id + ' 连续训练时样本可切换并保存，训练过程不会强制切回首项');
    }

    // 不同模型的观察编号互相隔离，刷新和 IndexedDB 恢复须保留完整训练集中的尾样本。
    for (const id of ['mlp', 'cnn', 'lstm', 'transformer', 'pinn']) {
      await selectModel(id);
      const restored = await state();
      assert.equal(restored.index, stored[id].index);
      assert.deepEqual(restored.checkpoint, stored[id].checkpoint);
      assert.deepEqual(restored.sample.input, stored[id].sample.input);
      checkInput(restored, id + ' 切回模型');
    }
    await page.reload({ waitUntil: 'networkidle' });
    await ready();
    for (const id of ['mlp', 'cnn', 'lstm', 'transformer', 'pinn']) {
      await selectModel(id);
      const restored = await state();
      assert.equal(restored.index, stored[id].index);
      assert.deepEqual(restored.checkpoint, stored[id].checkpoint);
      assert.deepEqual(restored.sample.input, stored[id].sample.input);
    }
    pass('五种模型分别保留样本视图，页面刷新后可恢复 24 之后的样本');

    // 改变随机种子会重建图像数据；编号保留不应被误称为相同的一张图。
    await selectModel('cnn');
    const oldData = await state();
    await scope.getByLabel('随机种子', { exact: true }).fill('7');
    await scope.getByRole('button', { name: '应用配置并新建实验', exact: true }).click();
    await ready();
    const newData = await state();
    assert.equal(newData.index, oldData.index);
    assert.notDeepEqual(newData.sample.input, oldData.sample.input);
    assert.match(newData.message, /编号|数据/);
    checkInput(newData, 'CNN 新种子的同编号图像');
    pass('数据定义改变时保留编号，并用新数据刷新观察且提示数据身份变化');

    // 用独立小型真实插件核验训练集变小的边界，避免依赖现有案例恰好固定的样本数。
    const extra = {
      id: 'sample-range-check', name: '样本范围扩展核验', version: '1.0.0', protocolVersion: 1,
      entry: 'models/sample-range-check/entry.js', dependencies: [], datasetKey: 'sample-range-check-v1',
      dataKeyFields: ['count'], datasetLabel: '独立线性训练数据', inputDescription: '一个有限数值', task: 'regression',
      defaultConfig: { count: 5, seed: 42 },
      configSchema: [{ key: 'count', label: '核验训练样本数量', type: 'select', options: [{ value: 5, label: '5' }, { value: 2, label: '2' }] }],
      capabilities: { training: true, singleStep: true, view2d: true, view3d: true, checkpoint: true }
    };
    await page.route('**/model-catalog.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: fs.readFileSync(path.join(__dirname, 'model-catalog.js'), 'utf8') + '\nwindow.YUNModelCatalog.push(' + JSON.stringify(extra) + ');'
    }));
    await page.route('**/models/sample-range-check/entry.js', route => route.fulfill({
      contentType: 'application/javascript', body: `window.YUNModelPlugins['sample-range-check']={create(config){
        const C=window.YUNModelCore,w=new C.Value(.2),sample=x=>({x:[x],y:2*x});
        return new C.SupervisedSession({id:'sample-range-check',version:'1.0.0',config,dataVersion:'sample-range-check-v1',parameters:[w],learningRate:.03,
          splits:{train:Array.from({length:config.count},(_,i)=>sample((i+1)/5)),validation:[sample(.25)],test:[sample(.45)]},
          predict:x=>w.mul(x[0]).data,loss:s=>w.mul(s.x[0]).sub(s.y).pow(2),
          observe:s=>({graph:{nodes:[{id:'x',label:'输入',layer:0,value:s.x[0]},{id:'y',label:'输出',layer:1,value:w.mul(s.x[0]).data}],edges:[{source:'x',target:'y',weight:w.data}]}})});
      }};`
    }));
    await page.reload({ waitUntil: 'networkidle' });
    await ready();
    await selectModel('sample-range-check');
    await selectSample(4);
    await scope.getByLabel('核验训练样本数量', { exact: true }).selectOption('2');
    await scope.getByRole('button', { name: '应用配置并新建实验', exact: true }).click();
    await ready();
    const smaller = await state();
    assert.equal(smaller.count, 2);
    assert.equal(smaller.index, 0);
    assert.equal(smaller.domIndex, 0);
    assert.match(smaller.message, /范围|样本.*1|首个|首项/);
    assert.deepEqual(smaller.sample.input, [.2]);
    pass('扩展模型训练集变小后回到有效首样本，并明确提示原编号已越界');

    assert.deepEqual(errors, [], '样本操作不产生页面运行错误');
    console.log('样本选择检查 ' + checks + '/' + checks + ' 通过。');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
