'use strict';

// 核验坐标二阶导、参数梯度、真实物理解训练，以及冻结检查点的原子恢复。
const assert = require('node:assert/strict');
const PINN = require('./models/pinn/entry.js');
const report = {checks:[],numeric:{}};
const session = PINN.create();
const twin = PINN.create();
assert.deepEqual(session.checkpoint(),twin.checkpoint());
report.checks.push('确定性初始化与完整初始状态');

const coordinateSets = Object.values(session._coordinates);
assert.equal(new Set(coordinateSets.flat()).size,59);
assert(coordinateSets.flat().every(z=>z>-1&&z<1));
assert.throws(()=>session.metrics('test'),/最终评估/);
assert.throws(()=>session.observe({split:'test'}),/不可用/);
assert.throws(()=>session.predict([0,1]),/单坐标/);
report.checks.push('内部坐标无重叠，边界另列；测试核验受控');

let derivativeError=0;
for (const z of [-0.83,-0.27,0.34,0.79]) {
  const h=1e-4;
  const measured=session._numericField(z);
  const numerical=(session.predict([z+h])-2*session.predict([z])+session.predict([z-h]))/(h*h);
  derivativeError=Math.max(derivativeError,Math.abs(measured.second-numerical));
}
assert(derivativeError<1e-6,`坐标二阶导误差 ${derivativeError}`);
report.numeric.coordinateSecondDerivativeError=derivativeError;
report.checks.push('网络坐标二阶导与中心差分一致');

session._parameters.forEach(p=>p.grad=0);
session._objective().backward();
const gradients=session._parameters.map(p=>p.grad);
let gradientError=0;
for(let i=0;i<session._parameters.length;i++) {
  const p=session._parameters[i], original=p.data, h=1e-6;
  p.data=original+h;const plus=session._objective().data;
  p.data=original-h;const minus=session._objective().data;
  p.data=original;
  gradientError=Math.max(gradientError,Math.abs((plus-minus)/(2*h)-gradients[i]));
}
assert(gradientError<1e-6,`参数梯度误差 ${gradientError}`);
report.numeric.parameterGradientError=gradientError;
report.checks.push('物理残差与边界联合目标的全部参数梯度核验');

const initial=session.metrics();
const initialParameters=session.checkpoint().parameters;
for(let i=0;i<500;i++)session.trainStep();
const trained=session.metrics(), validation=session.metrics('validation');
assert.notDeepEqual(session.checkpoint().parameters,initialParameters);
assert(trained.loss<initial.loss*0.05,`目标下降不足：${initial.loss} -> ${trained.loss}`);
assert(validation.rmse<0.05,`独立核验速度 RMSE ${validation.rmse}`);
assert(trained.boundaryLoss<0.005);
report.numeric.initial=initial;
report.numeric.trained=trained;
report.numeric.validation=validation;
report.checks.push('500 次真实 Adam 更新降低物理目标并接近解析解');

const checkpoint=session.checkpoint();
const recovered=PINN.create(checkpoint.config).restore(checkpoint);
assert.deepEqual(recovered.checkpoint(),checkpoint);
session.trainStep();recovered.trainStep();
assert.deepEqual(recovered.checkpoint(),session.checkpoint());
const beforeInvalid=recovered.checkpoint();
const invalid=JSON.parse(JSON.stringify(beforeInvalid));invalid.optimizer.v[0]=-1;
assert.throws(()=>recovered.restore(invalid),/优化器/);
assert.deepEqual(recovered.checkpoint(),beforeInvalid);
report.checks.push('Adam 检查点恢复后续训一致，无效检查点不覆盖旧实验');

const test=recovered.finalizeTest();
const frozen=recovered.checkpoint();
assert.throws(()=>recovered.trainStep(),/冻结/);
assert.throws(()=>recovered.restore(checkpoint),/解除/);
assert.deepEqual(recovered.finalizeTest(),test);
assert.deepEqual(recovered.checkpoint(),frozen);
const frozenCopy=PINN.create(frozen.config).restore(frozen);
assert.deepEqual(frozenCopy.metrics('test'),test);
assert.throws(()=>frozenCopy.trainStep(),/冻结/);
const observed=frozenCopy.observe({split:'validation',sampleIndex:3});
assert(observed.graph.nodes.every(n=>Number.isFinite(n.value)));
assert(observed.tensors.every(t=>t.values.every(Number.isFinite)));
assert.equal(observed.sample.prediction,frozenCopy.predict(observed.sample.input));
report.checks.push('冻结终评幂等、缓存可恢复、观察数据来自真实参数');
frozenCopy.dispose();
assert.throws(()=>frozenCopy.metrics(),/释放/);
report.checks.push('释放后的会话拒绝继续计算');
console.log(JSON.stringify(report,null,2));
