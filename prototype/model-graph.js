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
  return {build};
});
