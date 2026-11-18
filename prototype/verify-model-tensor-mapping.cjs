'use strict';
const assert=require('node:assert/strict');
const {buildTensor}=require('./model-graph.js');
let checks=0;
const check=(name,callback)=>{callback();checks++;console.log('通过：'+name);};
const tensor=(values,shape=[values.length],label='池化结果 1')=>({label,shape,values});

check('小幅更新保留真实逐格差值，不能被显示舍入抹除',()=>{
  const before=tensor([-.009609100085993074,.07962168981060522,0]);
  const current=tensor([-.009649422174191406,.07890376825290762,0]);
  const result=buildTensor(current,before,'change');
  assert.equal(result.changeReady,true);
  assert.equal(result.mode,'change');
  current.values.forEach((value,index)=>{
    assert.equal(result.cells[index].value,value);
    assert.equal(result.cells[index].previousValue,before.values[index]);
    assert.equal(result.cells[index].delta,value-before.values[index]);
    assert.equal(result.cells[index].displayValue,value-before.values[index]);
  });
  assert.equal(result.maxAbsDelta,Math.abs(current.values[1]-before.values[1]));
  assert.notEqual(result.cells[0].fill,result.cells[2].fill);
  assert.notEqual(result.cells[1].fill,result.cells[2].fill);
});

check('固定输入的零变化保持淡色，不制造训练动画',()=>{
  const input=tensor([0,.5,-.25],[3],'输入序列');
  const result=buildTensor(input,input,'change');
  assert.equal(result.changeReady,true);
  assert.equal(result.maxAbsDelta,0);
  assert.ok(result.cells.every(cell=>cell.delta===0&&cell.displayValue===0));
  assert.ok(result.cells.every(cell=>cell.fill==='rgba(105,76,211,0.1)'));
  assert.deepEqual(result.cells.map(cell=>cell.previousValue),input.values);
});

check('响应色阶固定，其他格子的最大值不改变同一数值的颜色',()=>{
  const a=buildTensor(tensor([.2,-.3,1]));
  const b=buildTensor(tensor([.2,-.3,100]));
  assert.equal(a.cells[0].fill,b.cells[0].fill);
  assert.equal(a.cells[1].fill,b.cells[1].fill);
  assert.notEqual(a.cells[2].fill,b.cells[2].fill);
  assert.notEqual(a.cells[0].fill,buildTensor(tensor([.4])).cells[0].fill);
  assert.ok(a.cells[1].fill.startsWith('rgba(24,133,127,'));
});

check('变化色阶按本张量最大绝对差缩放，同时保留原始差值',()=>{
  const before=tensor([0,0,0]);
  const a=buildTensor(tensor([.001,-.002,0]),before,'change');
  const b=buildTensor(tensor([.002,-.004,0]),before,'change');
  assert.deepEqual(a.cells.map(cell=>cell.fill),b.cells.map(cell=>cell.fill));
  assert.equal(a.maxAbsDelta,.002);
  assert.equal(b.maxAbsDelta,.004);
  assert.equal(a.cells[1].delta,-.002);
  assert.equal(b.cells[1].delta,-.004);
});

check('没有基线时回退当前响应，缺失值不转成零',()=>{
  for(const before of [null,undefined,{},tensor([],[0])]){
    const result=buildTensor(tensor([.2]),before,'change');
    assert.equal(result.changeReady,false);
    assert.equal(result.mode,'response');
    assert.equal(result.maxAbsDelta,0);
    assert.equal(result.cells[0].previousValue,null);
    assert.equal(result.cells[0].delta,null);
    assert.equal(result.cells[0].displayValue,.2);
  }
  const missing=buildTensor(tensor([null,undefined,NaN,Infinity,0]),tensor([0,0,0,0,0]),'change');
  assert.equal(missing.changeReady,false);
  assert.deepEqual(missing.cells.slice(0,4).map(cell=>cell.displayValue),[null,null,null,null]);
  assert.ok(missing.cells.slice(0,4).every(cell=>cell.fill==='#e0e4eb'));
  assert.equal(missing.cells[4].displayValue,0);
  assert.ok(missing.cells.every(cell=>cell.delta===null&&cell.previousValue===null));
  const incomplete=buildTensor(tensor([1,2]),tensor([1,NaN]),'change');
  assert.equal(incomplete.changeReady,false);
  assert.ok(incomplete.cells.every(cell=>cell.previousValue===null&&cell.delta===null));
});

check('标签、形状、元素数量或形状定义不匹配时不能计算对照',()=>{
  const current=tensor([1,2,3,4],[2,2]);
  for(const before of [
    tensor([1,2,3,4],[2,2],'池化结果 2'),
    tensor([1,2,3,4],[4]),
    tensor([1,2,3],[2,2]),
    {label:current.label,values:[1,2,3,4]},
    tensor([1,2,3,4],[1,4])
  ]){
    const result=buildTensor(current,before,'change');
    assert.equal(result.changeReady,false);
    assert.equal(result.mode,'response');
    assert.ok(result.cells.every(cell=>cell.delta===null&&cell.previousValue===null));
  }
  const malformed=tensor([1,2,3],[2,2]);
  assert.equal(buildTensor(malformed,malformed,'change').changeReady,false);
  const missingDimension=tensor([1],Array(1));
  assert.equal(buildTensor(missingDimension,missingDimension,'change').changeReady,false);
});

check('多层数组按顺序展平，布局保持末维与一维最多八列',()=>{
  const current=tensor([[[1,2]],[[3,4]]],[2,1,2]);
  const before=tensor([[[0,1]],[[2,3]]],[2,1,2]);
  const result=buildTensor(current,before,'change');
  assert.deepEqual(result.values,[1,2,3,4]);
  assert.deepEqual(result.cells.map(cell=>cell.index),[0,1,2,3]);
  assert.deepEqual(result.cells.map(cell=>cell.delta),[1,1,1,1]);
  assert.equal(result.columns,2);
  assert.equal(result.rows,2);
  const line=buildTensor(tensor(Array.from({length:10},(_,i)=>i)));
  assert.equal(line.columns,8);
  assert.equal(line.rows,2);
  const empty=buildTensor();
  assert.equal(empty.columns,1);
  assert.equal(empty.rows,0);
  assert.deepEqual(empty.cells,[]);
});

check('只读映射不修改冻结的观察数据，输出数组不共享输入数组',()=>{
  const freeze=value=>{if(value&&typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
  const current=freeze(tensor([[1,2],[3,4]],[2,2]));
  const before=freeze(tensor([[0,1],[2,3]],[2,2]));
  const currentCopy=structuredClone(current),beforeCopy=structuredClone(before);
  const result=buildTensor(current,before,'change');
  assert.deepEqual(current,currentCopy);
  assert.deepEqual(before,beforeCopy);
  result.values[0]=99;
  result.cells[0].value=99;
  assert.equal(current.values[0][0],1);
  assert.equal(before.values[0][0],0);
});

check('有限极值相减溢出时回退响应，避免生成无穷差值',()=>{
  const result=buildTensor(tensor([1e308]),tensor([-1e308]),'change');
  assert.equal(result.changeReady,false);
  assert.equal(result.mode,'response');
  assert.equal(result.cells[0].delta,null);
  assert.equal(result.cells[0].displayValue,1e308);
});

console.log('张量数值映射：'+checks+' 项通过。');
