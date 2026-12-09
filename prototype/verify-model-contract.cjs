'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {discover}=require('../scripts/model-catalog.cjs');
let checks=0;
for(const descriptor of discover().catalog){
  const plugin=require('./'+descriptor.entry);
  const session=plugin.create(descriptor.defaultConfig);
  for(const name of ['describe','trainStep','predict','metrics','finalizeTest','observe','checkpoint','restore','dispose'])assert.equal(typeof session[name],'function',descriptor.id+'/'+name);
  const initial=session.checkpoint();
  assert.throws(()=>session.metrics('test'));
  assert.throws(()=>session.observe(0,'test'));
  assert.throws(()=>session.predict([NaN]));
  assert.throws(()=>session.predict(new Array(2)));
  session.trainStep();
  assert.equal(session.metrics().step,1);
  assert.notDeepEqual(session.checkpoint(),initial);
  const saved=session.checkpoint();
  const resumed=plugin.create(descriptor.defaultConfig);resumed.restore(saved);
  assert.deepEqual(resumed.predict(session.observe(0).sample.input),session.predict(session.observe(0).sample.input));
  session.trainStep();resumed.trainStep();
  assert.deepEqual(resumed.checkpoint(),session.checkpoint(),descriptor.id+'精确续训');
  const before=session.checkpoint(),bad=JSON.parse(JSON.stringify(before));
  if(bad.parameters)bad.parameters[0]=null;else bad.state.weights[0][0][0]=null;
  assert.throws(()=>session.restore(bad));assert.deepEqual(session.checkpoint(),before);
  const final=session.finalizeTest();
  assert.deepEqual(session.finalizeTest(),final);
  assert.throws(()=>session.trainStep());
  assert.throws(()=>session.restore(initial));
  const frozen=plugin.create(descriptor.defaultConfig);frozen.restore(session.checkpoint());assert.deepEqual(frozen.finalizeTest(),final);assert.throws(()=>frozen.trainStep());
  frozen.dispose();assert.throws(()=>frozen.metrics());
  console.log('通过：'+descriptor.id+' 统一契约、输入拒绝、真实更新、续训、事务恢复与冻结');checks++;
}

// 在隔离目录添加第六个真实小插件，验证发现与运行均无需修改公共层。
// 干净检出没有被忽略的 .local 目录；检查自身先建立父目录，不能依赖开发机状态。
fs.mkdirSync(path.join(__dirname,'../.local'),{recursive:true});
const fixture=fs.mkdtempSync(path.join(__dirname,'../.local/model-catalog-'));
try{
  const actual=discover();
  for(const file of actual.assets){const relative=file.slice('models/'.length);const dest=path.join(fixture,relative);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(__dirname,file),dest);}
  const extra=path.join(fixture,'linear-check');fs.mkdirSync(extra);
  fs.writeFileSync(path.join(extra,'manifest.json'),JSON.stringify({id:'linear-check',name:'契约线性回归',protocolVersion:1,version:'1.0.0',entry:'entry.js',defaultConfig:{seed:42,learningRate:.03},configSchema:[]}));
  // 测试插件只依赖稳定公共计算接口，具有真实可训练参数。
  fs.writeFileSync(path.join(extra,'entry.js'), `const Core=require(${JSON.stringify(path.join(__dirname,'model-core.js'))});module.exports={id:'linear-check',create(config){const w=new Core.Value(.2);const sample=x=>({x:[x],y:2*x});return new Core.SupervisedSession({id:'linear-check',config,parameters:[w],dataVersion:'check-v1',learningRate:config.learningRate,splits:{train:[sample(.5),sample(1)],validation:[sample(.75)],test:[sample(.9)]},predict:x=>w.mul(x[0]).data,loss:s=>w.mul(s.x[0]).sub(s.y).pow(2)});}};`);
  const expanded=discover(fixture);assert.equal(expanded.catalog.length,6);assert.ok(expanded.assets.includes('models/linear-check/entry.js'));
  const linear=require(path.join(extra,'entry.js')).create({seed:42,learningRate:.03});const start=linear.metrics().loss;linear.trainStep();assert.ok(linear.metrics().loss<start);
  fs.writeFileSync(path.join(extra,'manifest.json'),JSON.stringify({id:'linear-check',name:'坏路径',protocolVersion:1,defaultConfig:{},configSchema:[],entry:'../../../package.json'}));assert.throws(()=>discover(fixture));checks++;
  console.log('通过：第六个插件自动发现、受控打包与真实训练；越界资源被拒绝');
}finally{
  const resolved=fs.realpathSync(fixture),allowed=path.resolve(__dirname,'../.local')+path.sep;
  if(!resolved.startsWith(allowed)||!path.basename(resolved).startsWith('model-catalog-'))throw new Error('拒绝清理非本次隔离目录');
  fs.rmSync(resolved,{recursive:true,force:true});
}
console.log('模型统一检查 '+checks+'/'+checks+' 通过。');
