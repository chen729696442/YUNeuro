'use strict';

// 用独立数值公式核验观察解释与真实参数更新；不把所选观察样本当作训练批次。
const assert=require('node:assert/strict');
const Core=require('./model-core.js');
const plugins=Object.fromEntries(['mlp','cnn','lstm','transformer','pinn'].map(id=>[id,require('./models/'+id+'/entry.js')]));
let checks=0;
const check=(name,callback)=>{callback();checks++;console.log('通过：'+name);};
const near=(actual,expected,label,tolerance=1e-12)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance*Math.max(1,Math.abs(expected)),label+'：实际 '+actual+'，期望 '+expected);
const range=count=>Array.from({length:count},(_,index)=>index);

function linearSession(batchSize=2) {
  const w=new Core.Value(.2,'斜率'),b=new Core.Value(-.1,'截距');
  const sample=x=>({x:[x],y:20*x});
  return new Core.SupervisedSession({id:'learning-check',config:{seed:42},parameters:[w,b],learningRate:.03,gradientClip:.25,batchSize,
    splits:{train:[1,2,3,4,5].map(sample),validation:[sample(.5)],test:[sample(.75)]},
    predict:x=>w.mul(x[0]).add(b).data,loss:s=>w.mul(s.x[0]).add(b).sub(s.y).pow(2)});
}

// 与标量自动微分图分离，直接从原始参数和像素重算该固定 CNN 的卷积、池化及损失。
function cnnReference(input,target,parameters,channels) {
  const maps=[],preactivations=[],pooled=[];
  for(let channel=0;channel<channels;channel++) {
    const pre=[],activation=[];
    for(let y=0;y<6;y++)for(let x=0;x<6;x++) {
      let value=parameters[channels*9+channel];
      for(let ky=0;ky<3;ky++)for(let kx=0;kx<3;kx++)value+=parameters[channel*9+ky*3+kx]*input[(y+ky)*8+x+kx];
      pre.push(value);activation.push(Math.tanh(value));
    }
    preactivations.push(pre);maps.push(activation);
    for(let y=0;y<3;y++)for(let x=0;x<3;x++) {
      const start=y*12+x*2;
      pooled.push((activation[start]+activation[start+1]+activation[start+6]+activation[start+7])/4);
    }
  }
  let logit=parameters[parameters.length-1];
  pooled.forEach((value,index)=>{logit+=value*parameters[channels*10+index];});
  const probability=1/(1+Math.exp(-logit));
  const loss=Math.max(logit,0)+Math.log1p(Math.exp(-Math.abs(logit)))-logit*target;
  return {preactivations,maps,pooled,logit,probability,loss};
}

check('五种方案准确声明计算阶段和训练范围，观察样本不改变真实训练批次',()=>{
  for(const [id,plugin] of Object.entries(plugins)) {
    const s=plugin.create(),checkpoint=s.checkpoint(),context=s.trainingContext();
    const count=s.describe().splitInfo.train;
    assert.equal(context.last,null,id+' 初始没有上次梯度的参数时刻');
    if(['cnn','lstm','transformer'].includes(id)) {
      assert.equal(context.kind,'batch');assert.equal(context.optimizer,'SGD');
      assert.deepEqual(context.next,{indices:[0,1,2,3],count:4});
    } else {
      assert.equal(context.kind,id==='pinn'?'physics':'full');
      assert.equal(context.optimizer,id==='pinn'?'Adam':'SGD');
      assert.deepEqual(context.next.indices,range(count));
      assert.equal(context.next.count,count);
      if(id==='pinn')assert.equal(context.next.boundaryCount,2);
    }
    const observed=s.observe(count-1);
    assert.deepEqual(s.trainingContext(),context,id+' 所选观察对象不改变批次');
    assert.deepEqual(s.checkpoint(),checkpoint,id+' 只读查询不改变检查点');
    assert.ok(observed.graph.axisNote);
    observed.graph.nodes.forEach(node=>assert.ok(observed.graph.layerLabels[node.layer],id+' 每个计算阶段均有语义标签'));
    if(id==='lstm')for(let t=0;t<6;t++)assert.equal(observed.graph.layerLabels[t],'t='+(t+1));
    context.next.indices[0]=999;
    assert.equal(s.trainingContext().next.indices[0],0,id+' 返回索引不共享内部数组');
    s.trainStep();
    const after=s.trainingContext();
    assert.equal(after.last.parameterStep,0);
    assert.equal(after.last.count,context.next.count);
    if(after.kind==='batch') {
      assert.deepEqual(after.last.indices,[0,1,2,3]);
      assert.deepEqual(after.next.indices,[4,5,6,7]);
    } else assert.deepEqual(after.last.indices,range(count));
    s.dispose();assert.throws(()=>s.trainingContext(),/释放/);
  }
});

check('循环小批次在数据尾部正确回绕，批次大于训练集时不重复采样',()=>{
  const s=linearSession();
  for(const expected of [[0,1],[2,3],[4,0],[1,2]]) {
    const step=s.metrics().step;
    assert.deepEqual(s.trainingContext().next.indices,expected);
    s.trainStep();
    assert.deepEqual(s.trainingContext().last.indices,expected);
    assert.equal(s.trainingContext().last.parameterStep,step);
    assert.deepEqual(s.lastUpdateTrace().sampleIndices,expected);
  }
  const full=linearSession(20);
  assert.deepEqual(full.trainingContext().next,{indices:[0,1,2,3,4],count:5});
  full.trainStep();
  assert.deepEqual(full.trainingContext().last.indices,[0,1,2,3,4]);
  assert.deepEqual(full.trainingContext().next.indices,[0,1,2,3,4]);
});

check('CNN 局部解释逐格等于独立卷积、Tanh、平均池化及二元交叉熵公式',()=>{
  for(const channels of [2,4]) {
    const s=plugins.cnn.create({channels});
    for(const step of [0,1]) {
      if(step)s.trainStep();
      for(const index of [0,31]) {
        const checkpoint=s.checkpoint(),observed=s.observe(index),e=observed.explanation;
        const reference=cnnReference(observed.sample.input,observed.sample.target,checkpoint.parameters,channels);
        assert.equal(e.kind,'cnn-local');assert.deepEqual(e.input,observed.sample.input);
        assert.equal(e.channels.length,channels);
        e.channels.forEach((channel,c)=>{
          assert.deepEqual(channel.kernel,checkpoint.parameters.slice(c*9,c*9+9));
          assert.equal(channel.bias,checkpoint.parameters[channels*9+c]);
          assert.equal(channel.preactivation.length,36);assert.equal(channel.activation.length,36);assert.equal(channel.pooled.length,9);
          channel.preactivation.forEach((value,i)=>near(value,reference.preactivations[c][i],'卷积加权输入'));
          channel.activation.forEach((value,i)=>near(value,reference.maps[c][i],'Tanh 激活'));
          channel.pooled.forEach((value,i)=>near(value,reference.pooled[c*9+i],'2×2 平均池化'));
          const tensor=observed.tensors.find(t=>t.label==='池化结果 '+(c+1));
          assert.deepEqual(channel.pooled,tensor.values);
        });
        assert.deepEqual(e.readout.weights,checkpoint.parameters.slice(channels*10,-1));
        assert.equal(e.readout.bias,checkpoint.parameters.at(-1));
        assert.equal(e.readout.target,observed.sample.target);
        e.readout.pooled.forEach((value,i)=>near(value,reference.pooled[i],'读出输入'));
        for(const key of ['logit','probability','loss'])near(e.readout[key],reference[key],'读出 '+key);
        near(e.readout.probability,observed.sample.prediction,'预测概率一致');
        assert.deepEqual(s.checkpoint(),checkpoint,'生成解释不训练、不改变梯度或优化器');
        e.input[0]=999;e.channels[0].kernel[0]=999;e.channels[0].preactivation[0]=999;e.readout.pooled[0]=999;
        assert.deepEqual(s.checkpoint(),checkpoint,'修改解释副本不触及内部参数');
        assert.notEqual(s.observe(index).explanation.input[0],999,'样本像素不共享');
        assert.notEqual(s.observe(index).explanation.channels[0].kernel[0],999,'卷积核不共享');
      }
    }
  }
});

check('CNN 一次真实更新记录原始批均损失、有限差分梯度及实际 SGD 参数变化',()=>{
  const s=plugins.cnn.create(),before=s.checkpoint();
  assert.equal(s.lastUpdateTrace(),null);
  const indices=s.trainingContext().next.indices,samples=indices.map(index=>s.observe(index).sample);
  const batchLoss=parameters=>samples.reduce((total,sample)=>total+cnnReference(sample.input,sample.target,parameters,2).loss,0)/samples.length;
  s.observe(31);s.trainStep();
  const after=s.checkpoint(),trace=s.lastUpdateTrace();
  assert.equal(trace.fromStep,0);assert.equal(trace.toStep,1);assert.equal(trace.optimizer,'SGD');
  assert.deepEqual(trace.sampleIndices,[0,1,2,3]);
  assert.equal(trace.learningRate,before.optimizer.learningRate);
  assert.equal(trace.gradientClip,before.optimizer.gradientClip);
  near(trace.batchLossBefore,batchLoss(before.parameters),'训练前真实批均 BCE');
  trace.parameters.forEach((p,i)=>{
    assert.equal(p.label,s.parameters[i].label);assert.equal(p.before,before.parameters[i]);assert.equal(p.after,after.parameters[i]);
    assert.equal(p.gradient,after.lastGradients[i]);assert.equal(p.appliedGradient,p.gradient*trace.gradientScale);
    assert.equal(p.after,p.before-trace.learningRate*p.gradient*trace.gradientScale,'严格保持原 SGD 运算顺序');
    const plus=before.parameters.slice(),minus=before.parameters.slice(),epsilon=1e-5;
    plus[i]+=epsilon;minus[i]-=epsilon;
    near(p.gradient,(batchLoss(plus)-batchLoss(minus))/(2*epsilon),'独立批损失有限差分梯度 '+i,2e-7);
  });
  near(trace.gradientNorm,Math.sqrt(trace.parameters.reduce((total,p)=>total+p.gradient*p.gradient,0)),'真实梯度范数');
  assert.equal(trace.gradientScale,Math.min(1,trace.gradientClip/trace.gradientNorm));
  const next=s.trainingContext().next.indices;s.observe(0);s.trainStep();
  const second=s.lastUpdateTrace();assert.equal(second.fromStep,1);assert.equal(second.toStep,2);assert.deepEqual(second.sampleIndices,next);
  second.parameters.forEach((p,i)=>assert.equal(p.before,after.parameters[i],'第二次回放来自实际前一步参数'));
});

check('发生裁剪的实际更新区分原始梯度与应用梯度，未重新训练生成回放',()=>{
  const s=linearSession(),before=s.checkpoint();
  const residuals=[1,2].map(x=>before.parameters[0]*x+before.parameters[1]-20*x);
  const gradient=[residuals.reduce((total,r,i)=>total+2*r*(i+1),0)/2,residuals.reduce((total,r)=>total+2*r,0)/2];
  s.trainStep();const after=s.checkpoint(),trace=s.lastUpdateTrace();
  assert.ok(trace.gradientScale<1);
  near(trace.batchLossBefore,residuals.reduce((total,r)=>total+r*r,0)/2,'真实裁剪批次的更新前损失');
  trace.parameters.forEach((p,i)=>{
    near(p.gradient,gradient[i],'裁剪前批均梯度');
    near(p.appliedGradient,gradient[i]*trace.gradientScale,'应用裁剪梯度');
    near(p.after,p.before-trace.learningRate*p.appliedGradient,'裁剪 SGD 公式');
    assert.equal(p.after,after.parameters[i]);
  });
  trace.sampleIndices[0]=999;trace.parameters[0].after=999;
  assert.deepEqual(s.checkpoint(),after,'修改查询结果不能改变训练状态');
  assert.notEqual(s.lastUpdateTrace().sampleIndices[0],999);
  assert.notEqual(s.lastUpdateTrace().parameters[0].after,999);
  assert.equal(s.metrics().step,1,'多次查询不能额外更新');
});

check('更新回放只驻留内存，恢复或释放清空，失败的恢复不破坏现有证据',()=>{
  const s=plugins.cnn.create();s.trainStep();
  const snapshot=s.checkpoint(),trace=s.lastUpdateTrace();
  assert.equal(Object.hasOwn(snapshot,'lastUpdateTrace'),false);
  assert.equal(Object.hasOwn(snapshot,'_lastUpdateTrace'),false);
  assert.equal(Object.hasOwn(snapshot,'trainingContext'),false);
  assert.throws(()=>s.restore({...snapshot,step:-1}),/存档/);
  assert.deepEqual(s.lastUpdateTrace(),trace);
  s.restore(snapshot);assert.equal(s.lastUpdateTrace(),null);assert.deepEqual(s.checkpoint(),snapshot);
  assert.deepEqual(s.trainingContext().last,{indices:[0,1,2,3],count:4,parameterStep:0});
  s.trainStep();assert.ok(s.lastUpdateTrace());s.dispose();
  assert.equal(s._lastUpdateTrace,null);
  assert.throws(()=>s.lastUpdateTrace(),/释放/);
});

check('PINN 混合物理量及壁面条目具有明确名称，不把坐标导数当作参数梯度',()=>{
  const s=plugins.pinn.create(),t=s.observe().tensors;
  assert.deepEqual(t.find(tensor=>tensor.label==='速度与坐标导数').valueLabels,['速度 u','坐标一阶导 du/dz','坐标二阶导 d²u/dz²','方程残差 r']);
  assert.deepEqual(t.find(tensor=>tensor.label==='已知壁面速度').valueLabels,['左壁速度 u(-1)','右壁速度 u(1)']);
  assert.equal(typeof s.lastUpdateTrace,'undefined','PINN 不伪造 SGD 参数更新回放');
  assert.equal(typeof plugins.mlp.create().lastUpdateTrace,'undefined','原 MLP 本轮未提供历史更新回放');
});

console.log('学习过程与更新证据：'+checks+' 项通过。');
