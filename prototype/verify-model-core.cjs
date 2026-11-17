'use strict';
const assert = require('node:assert/strict');
const Core = require('./model-core.js');
let checks = 0;
function check(name, callback) { callback(); checks += 1; console.log('通过：' + name); }
function close(actual, expected, tolerance = 2e-6) { assert.ok(Math.abs(actual - expected) < tolerance, actual + ' 与 ' + expected + ' 不一致'); }
function gradientCheck(formula, first, second) {
  const a = new Core.Value(first), b = new Core.Value(second), epsilon = 1e-5;
  formula(a,b).backward();
  const numeric = (x,y) => Core.withNoGrad(() => formula(new Core.Value(x),new Core.Value(y)).data);
  close(a.grad,(numeric(first+epsilon,second)-numeric(first-epsilon,second))/(2*epsilon));
  close(b.grad,(numeric(first,second+epsilon)-numeric(first,second-epsilon))/(2*epsilon));
}
check('四则、共享节点和幂的有限差分', () => gradientCheck((a,b) => a.mul(a).add(a.mul(b)).div(b.sub(2)).pow(2),0.4,-0.7));
check('Tanh、Sigmoid、指数与对数的有限差分', () => gradientCheck((a,b) => a.tanh().add(b.sigmoid()).exp().log().pow(2),0.4,-0.7));
check('ReLU、平方根和 softplus 的有限差分', () => gradientCheck((a,b) => a.relu().add(2).sqrt().add(b.softplus()),0.4,-0.7));
check('稳定交叉熵与极端输入', () => {
  for (const input of [-1000,1000]) {
    const value = new Core.Value(input);
    const loss = value.softplus().sub(value.mul(1));
    loss.backward();
    assert.ok(Number.isFinite(loss.data));
    assert.ok(Number.isFinite(value.grad));
  }
});
check('无梯度观察不修改原参数或建立计算图', () => {
  const value = new Core.Value(0.5);
  value.grad = 7;
  const output = Core.withNoGrad(() => value.mul(2).tanh());
  assert.equal(output.requiresGrad,false);
  assert.equal(output.parents.length,0);
  assert.equal(value.grad,7);
});
function linear(testTarget = 0) {
  const w = new Core.Value(0.1,'w');
  const b = new Core.Value(0,'b');
  const predict = x => w.mul(x[0]).add(b);
  const samples = [-1,-0.5,0.5,1].map(x=>({x:[x],y:2*x}));
  return new Core.SupervisedSession({id:'linear-check',version:'1.0.0',config:{learningRate:0.05,seed:1},dataVersion:'linear-v1',parameters:[w,b],learningRate:0.05,batchSize:2,splits:{train:samples,validation:[{x:[-0.75],y:-1.5},{x:[0.75],y:1.5}],test:[{x:[0],y:testTarget}]},predict:x=>predict(x).data,loss:s=>predict(s.x).sub(s.y).pow(2)});
}
check('真实参数更新使已知线性问题的训练误差下降', () => {
  const session = linear();
  const before = session.metrics().loss;
  for (let i=0;i<80;i++) session.trainStep();
  assert.ok(session.metrics().loss < before * 0.01);
  assert.equal(session.step,80);
});
check('改变测试目标不影响训练参数或训练历史', () => {
  const a=linear(),b=linear(999);
  for(let i=0;i<10;i++){a.trainStep();b.trainStep();}
  assert.deepEqual(a.checkpoint().parameters,b.checkpoint().parameters);
  assert.deepEqual(a.history,b.history);
  assert.throws(()=>a.metrics('test'),/测试集/);
  assert.throws(()=>a.observe(0,'test'),/测试/);
});
check('检查点完整恢复并精确续训', () => {
  const a=linear(),b=linear();
  for(let i=0;i<7;i++)a.trainStep();
  b.restore(a.checkpoint());
  assert.deepEqual(a.checkpoint(),b.checkpoint());
  a.trainStep();b.trainStep();
  assert.deepEqual(a.checkpoint(),b.checkpoint());
});
check('非法检查点不覆盖当前参数或状态', () => {
  const session=linear();session.trainStep();
  const before=session.checkpoint();
  for(const mutate of [s=>s.parameters[0]=null,s=>s.cursor=-1,s=>s.config.seed=2,s=>s.modelVersion='2.0.0',s=>s.history[0].loss=-1,s=>s.randomState.stochasticTraining=true]){
    const malformed=Core.clone(before);mutate(malformed);
    assert.throws(()=>session.restore(malformed));
    assert.deepEqual(session.checkpoint(),before);
  }
});
check('冻结终评缓存、恢复冻结和禁止续训', () => {
  const session=linear();session.trainStep();
  const beforeFinal=session.checkpoint();
  const first=session.finalizeTest(),state=session.checkpoint();
  assert.deepEqual(session.finalizeTest(),first);
  assert.equal(session.testExposure,1);
  assert.throws(()=>session.restore(beforeFinal),/解除冻结/);
  const restored=linear().restore(state);
  assert.deepEqual(restored.metrics('test'),first);
  assert.throws(()=>restored.trainStep(),/冻结/);
  assert.deepEqual(restored.checkpoint(),state);
});
console.log('小模型计算核心：' + checks + ' 项通过。');
