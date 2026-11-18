(function (root,factory) {
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.YUNModelGraph=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const finite=value=>typeof value==='number'&&Number.isFinite(value);
  const signColor=(value,alpha)=>value<0?'rgba(24,133,127,'+alpha+')':'rgba(105,76,211,'+alpha+')';
  // 响应使用固定单调映射，不随每帧最大值改变；变化模式明确按本次最大差缩放。
  const responseStrength=value=>Math.abs(value)/(1+Math.abs(value));
  const edgeKey=edge=>JSON.stringify([edge.source,edge.target,edge.kind||'numeric']);
  function build(graph,before,mode='response') {
    graph=graph||{nodes:[],edges:[]};
    const changeReady=!!before;
    const previousNodes=new Map((before?.nodes||[]).map(node=>[node.id,node.value]));
    const previousEdges=new Map((before?.edges||[]).map(edge=>[edgeKey(edge),edge]));
    const nodes=(graph.nodes||[]).map(node=>({...node,delta:changeReady&&finite(node.value)&&finite(previousNodes.get(node.id))?node.value-previousNodes.get(node.id):null}));
    const edges=(graph.edges||[]).map(edge=>{
      const kind=edge.kind||(finite(edge.weight)?'numeric':'structure');
      const old=previousEdges.get(edgeKey(edge));
      const value=kind==='structure'||!finite(edge.weight)?null:edge.weight;
      return {...edge,kind,value,delta:changeReady&&finite(value)&&finite(old?.weight)?value-old.weight:null};
    });
    const nodeDeltaMax=Math.max(0,...nodes.map(node=>Math.abs(node.delta||0)));
    const edgeDeltaMax=Math.max(0,...edges.map(edge=>Math.abs(edge.delta||0)));
    const changes=mode==='change'&&changeReady;
    for(const node of nodes){
      const value=changes?node.delta:node.value;
      const strength=finite(value)?(changes?(nodeDeltaMax?Math.abs(value)/nodeDeltaMax:0):responseStrength(value)):0;
      node.fill=finite(value)?signColor(value,.1+.85*strength):'#e0e4eb';
      node.radius=6+7*strength;
      node.displayValue=finite(value)?value:null;
    }
    for(const edge of edges){
      const value=changes?edge.delta:edge.value;
      const strength=finite(value)?(changes?(edgeDeltaMax?Math.abs(value)/edgeDeltaMax:0):responseStrength(value)):0;
      edge.width=edge.kind==='structure'?.8:.65+3.7*strength;
      edge.color=edge.kind==='structure'?'#cbd2de':signColor(value||0,.13+.69*strength);
    }
    return {nodes,edges,changeReady,nodeDeltaMax,edgeDeltaMax,mode:changes?'change':'response'};
  }
  function buildTensor(tensor,beforeTensor,mode='response') {
    const values=Array.isArray(tensor?.values)?tensor.values.flat(Infinity):[];
    const previousValues=Array.isArray(beforeTensor?.values)?beforeTensor.values.flat(Infinity):[];
    const shape=Array.isArray(tensor?.shape)?tensor.shape:[];
    const previousShape=Array.isArray(beforeTensor?.shape)?beforeTensor.shape:[];
    // 只有同名、同形状且数据完整的张量才能逐格比较；缺失数据不能充当零值。
    const validShape=(source,length)=>Array.isArray(source)&&Array.from(source).every(size=>Number.isSafeInteger(size)&&size>=0)&&source.reduce((total,size)=>total*size,1)===length;
    const comparable=values.length>0&&typeof tensor?.label==='string'&&tensor.label===beforeTensor?.label&&
      validShape(tensor?.shape,values.length)&&validShape(beforeTensor?.shape,previousValues.length)&&
      shape.length===previousShape.length&&shape.every((size,index)=>size===previousShape[index])&&
      values.length===previousValues.length&&values.every(finite)&&previousValues.every(finite);
    const deltas=comparable?values.map((value,index)=>value-previousValues[index]):[];
    // 有限输入的相减也可能溢出；此时回退响应视图，不显示无穷大的伪差值。
    const changeReady=comparable&&deltas.every(finite);
    const changes=mode==='change'&&changeReady;
    const maxAbsDelta=changeReady?deltas.reduce((max,value)=>Math.max(max,Math.abs(value)),0):0;
    const lastDimension=shape[shape.length-1];
    const columns=shape.length>=2&&Number.isSafeInteger(lastDimension)&&lastDimension>0?lastDimension:Math.max(1,Math.min(values.length,8));
    const rows=Math.ceil(values.length/columns);
    const cells=values.map((value,index)=>{
      const previousValue=changeReady?previousValues[index]:null;
      const delta=changeReady?deltas[index]:null;
      const displayValue=changes?delta:finite(value)?value:null;
      const strength=finite(displayValue)?(changes?(maxAbsDelta?Math.abs(displayValue)/maxAbsDelta:0):responseStrength(displayValue)):0;
      return {index,value,previousValue,delta,displayValue,fill:finite(displayValue)?signColor(displayValue,.1+.85*strength):'#e0e4eb'};
    });
    return {values,cells,changeReady,mode:changes?'change':'response',maxAbsDelta,columns,rows};
  }
  return {build,buildTensor};
});
