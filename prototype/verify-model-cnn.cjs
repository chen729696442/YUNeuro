'use strict';
const assert = require('node:assert/strict');
const Core = require('./model-core.js');
const plugin = require('./models/cnn/entry.js');
let checks=0;
function check(name,callback){callback();checks++;console.log('通过：'+name);}
check('输入尺寸与参数配置校验',()=>{
  const session=plugin.create();
  assert.equal(session.parameters.length,39);
  assert.deepEqual(session.describe().splitInfo,{train:32,validation:12,test:12,total:56});
  assert.throws(()=>session.predict([0,1]),/输入/);
  assert.throws(()=>plugin.create({channels:3}),/通道/);
  assert.throws(()=>plugin.create({learningRate:0}),/学习率/);
  assert.throws(()=>plugin.create({dataset:'anything'}),/未支持/);
  assert.throws(()=>plugin.create(null),/对象/);
});
check('卷积核、偏置和输出权重通过有限差分梯度检查',()=>{
  const session=plugin.create();
  const sample=session.splits.train[0],epsilon=1e-5;
  session.parameters.forEach(p=>p.grad=0);
  session.debug.loss(sample).backward();
  const analytic=session.parameters.map(p=>p.grad);
  for(const index of [0,8,9,17,18,19,20,38]){
    const parameter=session.parameters[index],initial=parameter.data;
    parameter.data=initial+epsilon;
    const plus=Core.withNoGrad(()=>session.debug.loss(sample).data);
    parameter.data=initial-epsilon;
    const minus=Core.withNoGrad(()=>session.debug.loss(sample).data);
    parameter.data=initial;
    const numeric=(plus-minus)/(2*epsilon);
    assert.ok(Math.abs(analytic[index]-numeric)<2e-6,'参数 '+index+' 梯度不符');
  }
});
check('观察值来自实际卷积、池化和参数',()=>{
  const session=plugin.create(),view=session.observe();
  assert.equal(view.sample.input.length,64);
  assert.deepEqual(view.tensors.map(t=>t.shape),[[8,8],[3,3],[6,6],[3,3],[3,3],[6,6],[3,3]]);
  for(const tensor of view.tensors){assert.equal(tensor.values.length,tensor.shape.reduce((a,b)=>a*b,1));assert.ok(tensor.values.every(Number.isFinite));}
  assert.ok(view.graph.nodes.length>0&&view.graph.edges.length>0);
});
check('真实训练降低损失且能恢复后精确续训',()=>{
  const session=plugin.create(),before=session.metrics().loss;
  for(let i=0;i<800;i++)session.trainStep();
  assert.ok(session.metrics().loss<before*0.5);
  assert.ok(session.metrics('validation').accuracy>=0.9);
  const restored=plugin.create().restore(session.checkpoint());
  session.trainStep();restored.trainStep();
  assert.deepEqual(restored.checkpoint(),session.checkpoint());
});
check('测试集在冻结前受限、冻结后只读',()=>{
  const session=plugin.create();
  assert.throws(()=>session.metrics('test'),/测试集/);
  const before=session.parameters.map(p=>p.data);
  const test=session.finalizeTest();
  assert.equal(test.count,12);
  assert.deepEqual(session.parameters.map(p=>p.data),before);
  assert.deepEqual(session.finalizeTest(),test);
  const restored=plugin.create().restore(session.checkpoint());
  assert.throws(()=>restored.trainStep(),/冻结/);
});
console.log('小型 CNN：'+checks+' 项通过。');
