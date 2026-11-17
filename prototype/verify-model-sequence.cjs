/* 数值与协议检查：独立序列划分、梯度、因果掩码、更新及冻结恢复。 */
const assert = require('node:assert/strict');
const Core = require('./model-core.js');
const Data = require('./models/_shared/sequence-data.js');
const plugins = [require('./models/lstm/entry.js'),require('./models/transformer/entry.js')];
let checks=0;
function check(name,callback) {callback();checks++;console.log('PASS '+name);}
function close(actual,expected,tolerance,label) {
  assert.ok(Math.abs(actual-expected)<=tolerance*Math.max(1,Math.abs(actual),Math.abs(expected)),`${label}: ${actual} vs ${expected}`);
}

check('完整序列分组互斥且可复现',()=>{
  const splits=Data.create();
  assert.deepEqual(splits,Data.create());
  const groups=Object.values(splits).map(samples=>new Set(samples.map(sample=>sample.groupId)));
  assert.equal(groups[0].size,36);assert.equal(groups[1].size,12);assert.equal(groups[2].size,12);
  for(let a=0;a<groups.length;a++)for(let b=a+1;b<groups.length;b++)for(const id of groups[a])assert.equal(groups[b].has(id),false);
  for(const samples of Object.values(splits))for(const sample of samples) {assert.equal(sample.x.length,6);assert.ok(sample.x.every(Number.isFinite));assert.ok(Number.isFinite(sample.y));}
});

for(const plugin of plugins) {
  const id=plugin.id;
  const session=plugin.create();
  const sample=session.splits.train[0];
  check(id+' 关键参数的自动微分符合中心差分',()=>{
    const parameters=session.debug.parameters;
    parameters.forEach(p=>p.grad=0);
    session.debug.loss(sample).backward();
    // 首、中、末参数覆盖输入映射、循环/注意力、归一化或输出读出。
    const indices=[0,Math.floor(parameters.length/7),Math.floor(parameters.length/3),Math.floor(parameters.length/2),Math.floor(parameters.length*2/3),parameters.length-2,parameters.length-1];
    for(const index of indices) {
      const p=parameters[index],old=p.data,analytical=p.grad,h=1e-5;
      p.data=old+h;const plus=Core.withNoGrad(()=>session.debug.loss(sample).data);
      p.data=old-h;const minus=Core.withNoGrad(()=>session.debug.loss(sample).data);
      p.data=old;
      close(analytical,(plus-minus)/(2*h),2e-5,id+' 参数 '+index);
    }
  });
  check(id+' 不兼容输入和非法配置在计算前拒绝',()=>{
    assert.throws(()=>session.predict([0,1]),/6 个/);
    assert.throws(()=>session.predict([0,1,2,3,4,NaN]),/有限数值/);
    assert.throws(()=>session.predict(Array(6)),/有限数值/);
    assert.throws(()=>session.predict([[0],[1],[2],[3],[4],[5]]),/有限数值/);
    assert.throws(()=>plugin.create({dataset:'错误案例'}),/不支持的字段/);
    assert.throws(()=>plugin.create('错误配置'),/字段对象/);
    assert.throws(()=>plugin.create({learningRate:-.1}),/学习率/);
    assert.throws(()=>plugin.create({seed:1.1}),/种子/);
    assert.throws(()=>plugin.create(id==='lstm'?{hiddenSize:5}:{modelWidth:5}));
  });
  check(id+' 一次更新只用训练集',()=>{
    const a=plugin.create(),b=plugin.create();
    b.splits.validation.forEach(s=>s.y+=1000);
    b.splits.test.forEach(s=>s.y-=1000);
    a.trainStep();b.trainStep();
    assert.deepEqual(a.checkpoint().parameters,b.checkpoint().parameters);
    assert.equal(a.step,1);assert.equal(b.step,1);
    assert.throws(()=>a.metrics('test'),/测试集/);
    assert.throws(()=>a.observe(0,'test'),/测试样本/);
  });
  check(id+' 多步真实更新降低该固定训练案例的损失',()=>{
    const initial=session.metrics().loss,weights=session.checkpoint().parameters;
    for(let i=0;i<120;i++)session.trainStep();
    assert.notDeepEqual(session.checkpoint().parameters,weights);
    assert.ok(session.metrics().loss<initial*.8,`${initial} -> ${session.metrics().loss}`);
    assert.ok(Number.isFinite(session.metrics('validation').loss));
    console.log('  '+id+' 训练 MSE '+initial.toFixed(6)+' -> '+session.metrics().loss.toFixed(6));
  });
  check(id+' 完整检查点恢复后精确续训',()=>{
    const snapshot=session.checkpoint(),restored=plugin.create(snapshot.config);
    restored.restore(snapshot);
    assert.deepEqual(restored.checkpoint(),snapshot);
    assert.equal(restored.predict(sample.x),session.predict(sample.x));
    session.trainStep();restored.trainStep();
    assert.deepEqual(restored.checkpoint(),session.checkpoint());
    const before=restored.checkpoint(),broken=structuredClone(before);broken.parameters[0]=NaN;
    assert.throws(()=>restored.restore(broken));
    assert.deepEqual(restored.checkpoint(),before);
  });
  check(id+' 冻结终评缓存及恢复后不可继续更新',()=>{
    const result=session.finalizeTest(),snapshot=session.checkpoint();
    assert.equal(result.count,12);assert.deepEqual(session.finalizeTest(),result);
    assert.equal(session.testExposure,1);assert.throws(()=>session.trainStep(),/冻结/);
    const restored=plugin.create(snapshot.config);restored.restore(snapshot);
    assert.deepEqual(restored.finalizeTest(),result);assert.equal(restored.testExposure,1);
    assert.throws(()=>restored.trainStep(),/冻结/);
  });
  check(id+' 观察张量与图来自当前真实前向计算',()=>{
    const observed=session.observe(0),actual=Core.withNoGrad(()=>session.debug.forward(sample.x));
    assert.equal(observed.sample.prediction,actual.prediction.data);
    assert.ok(observed.graph.nodes.every(node=>Number.isFinite(node.value)));
    assert.ok(observed.tensors.every(t=>t.shape.reduce((a,b)=>a*b,1)===t.values.length&&t.values.every(Number.isFinite)));
    const ids=new Set(observed.graph.nodes.map(n=>n.id));
    assert.ok(observed.graph.edges.every(e=>ids.has(e.source)&&ids.has(e.target)));
    if(id==='lstm') {
      for(const gate of ['i','f','o'])assert.ok(actual.trace[gate].flat().every(value=>value>0&&value<1));
      assert.equal(actual.trace.h.length,6);assert.equal(actual.trace.c.length,6);
    } else {
      for(const head of actual.attention)for(let row=0;row<6;row++) {
        close(head[row].reduce((a,b)=>a+b,0),1,1e-12,'注意力行和');
        for(let source=row+1;source<6;source++)assert.equal(head[row][source],0);
      }
      // 改变未来输入不得改变过去位置的表示：检查因果掩码的实际计算效果。
      const changed=sample.x.slice();changed[5]+=.7;
      const other=Core.withNoGrad(()=>session.debug.forward(changed));
      assert.deepEqual(other.representations.slice(0,5),actual.representations.slice(0,5));
    }
  });
  check(id+' 较宽配置也可更新并恢复',()=>{
    const options=id==='lstm'?{hiddenSize:6}:{modelWidth:6};
    const wider=plugin.create(options);wider.trainStep();
    const checkpoint=wider.checkpoint(),restored=plugin.create(checkpoint.config);restored.restore(checkpoint);
    assert.deepEqual(restored.checkpoint(),checkpoint);
    assert.ok(Number.isFinite(wider.observe().sample.prediction));
    wider.dispose();assert.throws(()=>wider.trainStep(),/释放/);
  });
}
console.log(`序列模型检查 ${checks}/${checks} 通过。`);
