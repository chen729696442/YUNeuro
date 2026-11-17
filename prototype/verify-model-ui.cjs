'use strict';
// 检查真实浏览器交互与存储，不以按钮存在替代模型训练核验。
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {chromium}=require('playwright');
const base=process.env.UI_BASE_URL||'http://127.0.0.1:5173';
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1500,height:1100},acceptDownloads:true});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(12000);let checks=0;
  const scope=page.locator('.mw-workbench');
  const state=()=>scope.evaluate(el=>{const c=el.__vue__;return {id:c.activeId,busy:c.busy,running:c.running,dimension:c.dimension,history:JSON.parse(JSON.stringify(c.history)),checkpoint:c._session.checkpoint(),error:c.error,step:c.train.step,frozen:c.frozen};});
  const ready=()=>page.waitForFunction(()=>{const c=document.querySelector('.mw-workbench')?.__vue__;return c&&c.activeId&&!c.busy&&!c.computing;});
  const select=async id=>{await scope.getByLabel('选择训练模型').selectOption(id);await ready();assert.equal((await state()).id,id);};
  try{
    await page.goto(base+'/#models',{waitUntil:'networkidle'});await ready();
    assert.equal(await scope.getByLabel('选择训练模型').locator('option').count(),5);
    const saved={};
    for(const id of ['mlp','cnn','lstm','transformer','pinn']){
      await select(id);const before=await state();
      const fields=await scope.evaluate(el=>Array.from(el.querySelectorAll('.mw-config .mw-field input,.mw-config .mw-field select'),field=>({label:field.getAttribute('aria-label'),value:field.value})));assert.ok(fields.length>0);assert.ok(fields.every(field=>field.value!==''),id+' 配置字段不能空白');
      await scope.getByRole('button',{name:'单次更新',exact:true}).click();await ready();const after=await state();assert.equal(after.step,before.step+1);assert.notDeepEqual(after.checkpoint,before.checkpoint);
      await scope.getByRole('button',{name:'三维',exact:true}).click();assert.equal((await state()).dimension,'3d');assert.deepEqual((await state()).checkpoint,after.checkpoint);
      const beforeRotation=await scope.locator('.mw-network-canvas').evaluate(canvas=>canvas.toDataURL());await scope.getByRole('button',{name:'向左旋转三维结构',exact:true}).click();assert.deepEqual((await state()).checkpoint,after.checkpoint);assert.notEqual(await scope.locator('.mw-network-canvas').evaluate(canvas=>canvas.toDataURL()),beforeRotation);
      if(id==='pinn')assert.equal(await scope.locator('.mw-solution-canvas').count(),1);
      saved[id]=(await state());console.log('通过：'+id+' 真实更新与三维切换');checks++;
    }
    await select('mlp');assert.deepEqual((await state()).checkpoint,saved.mlp.checkpoint);assert.deepEqual((await state()).history,saved.mlp.history);checks++;
    await scope.getByRole('button',{name:'开始训练',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.mw-workbench').__vue__.train.step>=4);await select('cnn');assert.equal((await state()).running,false);checks++;
    const preFinal=await scope.evaluate(el=>JSON.stringify(el.__vue__.envelope()));
    await scope.getByRole('button',{name:'冻结并最终评估',exact:true}).click();await scope.getByRole('button',{name:'确认冻结',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.mw-workbench').__vue__.frozen);await ready();
    const frozen=await state();assert.ok(frozen.checkpoint.finalized);assert.equal(await scope.getByRole('button',{name:'开始训练',exact:true}).isDisabled(),true);
    const downloadEvent=page.waitForEvent('download');await scope.getByRole('button',{name:'导出 JSON',exact:true}).click();const download=await downloadEvent;const bytes=[];for await(const chunk of await download.createReadStream())bytes.push(chunk);const exported=Buffer.concat(bytes);assert.equal(JSON.parse(exported).checkpoint.finalized,true);checks++;
    await select('lstm');await select('cnn');assert.deepEqual((await state()).checkpoint,frozen.checkpoint);assert.equal((await state()).frozen,true);checks++;
    await scope.locator('input[type=file]').setInputFiles({name:'saved.json',mimeType:'application/json',buffer:exported});await ready();assert.deepEqual((await state()).checkpoint,frozen.checkpoint);checks++;
    const original=(await state()).checkpoint;await scope.locator('input[type=file]').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from('{"bad":true}')});await ready();assert.deepEqual((await state()).checkpoint,original);assert.match((await state()).error,/导入失败/);checks++;
    await scope.locator('input[type=file]').setInputFiles({name:'old-before-final.json',mimeType:'application/json',buffer:Buffer.from(preFinal)});await ready();assert.deepEqual((await state()).checkpoint,original);assert.match((await state()).error,/不能用旧档案解除冻结/);checks++;
    await scope.getByRole('button',{name:'关闭错误提示'}).click();await page.reload({waitUntil:'networkidle'});await ready();await select('cnn');assert.equal((await state()).frozen,true);checks++;
    await select('lstm');await scope.getByRole('button',{name:'冻结并最终评估',exact:true}).click();await scope.getByRole('button',{name:'确认冻结',exact:true}).click();await ready();await select('transformer');assert.ok(await scope.evaluate(el=>el.__vue__.exposure>0));
    await select('lstm');await scope.getByLabel('初始化种子',{exact:true}).selectOption('7');await scope.getByRole('button',{name:'应用配置并新建实验',exact:true}).click();await ready();assert.equal((await state()).frozen,false);assert.ok(await scope.evaluate(el=>el.__vue__.exposure>0));checks++;
    await select('transformer');await scope.getByRole('button',{name:'三维',exact:true}).click();
    for(const width of [1500,1024,736,390,320]){
      await page.setViewportSize({width,height:1100});
      for(const scale of [100,150]){
        await page.evaluate(scale=>window.neuroApp.setFontScale(scale),scale);await page.waitForTimeout(35);
        const problems=await scope.evaluate(el=>{
          const out=[];if(document.documentElement.scrollWidth>innerWidth+1)out.push('页面横向溢出');
          for(const control of el.querySelectorAll('select,input,button,canvas')){const rect=control.getBoundingClientRect();if(rect.width&&(rect.left< -1||rect.right>innerWidth+1))out.push(control.getAttribute('aria-label')||control.textContent);}
          return out;
        });assert.deepEqual(problems,[],width+'px / '+scale+'%');
      }
    }checks++;
    await page.setViewportSize({width:1500,height:1100});await page.evaluate(()=>window.neuroApp.setFontScale(100));
    fs.mkdirSync(path.join(__dirname,'../.local'),{recursive:true});await page.screenshot({path:path.join(__dirname,'../.local/multimodel-desktop.png'),fullPage:true});
    await select('cnn');await page.setViewportSize({width:390,height:1100});await page.screenshot({path:path.join(__dirname,'../.local/multimodel-mobile.png'),fullPage:true});
    // 隔离响应中的第六个真实线性插件，不修改任何现有模型或公共页面。
    const extra={id:'linear-ui-check',name:'线性扩展核验',version:'1.0.0',protocolVersion:1,entry:'models/linear-ui-check/entry.js',dependencies:[],datasetKey:'linear-check-v1',datasetLabel:'独立线性数据',inputDescription:'一个有限数值',task:'regression',defaultConfig:{learningRate:.03,seed:42},configSchema:[{key:'learningRate',label:'学习率',type:'number',min:.001,max:.1,step:.001}],capabilities:{training:true,singleStep:true,view2d:true,view3d:true,checkpoint:true}};
    await page.route('**/model-catalog.js',route=>route.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join(__dirname,'model-catalog.js'),'utf8')+'\nwindow.YUNModelCatalog.push('+JSON.stringify(extra)+');'}));
    await page.route('**/models/linear-ui-check/entry.js',route=>route.fulfill({contentType:'application/javascript',body:`window.YUNModelPlugins['linear-ui-check']={create(config){const C=window.YUNModelCore,w=new C.Value(.2),sample=x=>({x:[x],y:2*x});const forward=x=>{if(!Array.isArray(x)||x.length!==1||!Number.isFinite(x[0]))throw Error('需要一个有限数值');return w.mul(x[0]);};return new C.SupervisedSession({id:'linear-ui-check',version:'1.0.0',config,dataVersion:'linear-check-v1',parameters:[w],learningRate:config.learningRate,splits:{train:[sample(.5),sample(1)],validation:[sample(.75)],test:[sample(.9)]},predict:x=>forward(x).data,loss:s=>forward(s.x).sub(s.y).pow(2),observe:s=>({graph:{nodes:[{id:'x',label:'输入',layer:0,value:s.x[0]},{id:'y',label:'输出',layer:1,value:forward(s.x).data}],edges:[{source:'x',target:'y',weight:w.data}]},tensors:[{label:'真实权重',shape:[1],values:[w.data],scope:'当前参数'}]})});}};`}));
    await page.reload({waitUntil:'networkidle'});await ready();assert.equal(await scope.getByLabel('选择训练模型').locator('option').count(),6);await select('linear-ui-check');const linearBefore=await state();await scope.getByRole('button',{name:'单次更新',exact:true}).click();await ready();assert.ok(await scope.evaluate(el=>el.__vue__.train.loss<el.__vue__.history[0].train));assert.equal((await state()).step,linearBefore.step+1);checks++;
    assert.deepEqual(errors,[]);console.log('多模型界面 '+checks+'/'+checks+' 通过；无页面运行错误。');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
