'use strict';
// Run from any directory: node backend/scripts/generate-snapshot-fixtures.cjs
// These fixtures use the real browser calculation modules; no DOM or network is involved.
const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../../prototype/engine.js');
const Experiments = require('../../prototype/experiments.js');
const config = { hidden: [3], activation: 'tanh', dataset: 'xor', loss: 'bce', learningRate: .08, seed: 42 };
const comparison = Experiments.createComparison({baseConfig: config, factor: 'activation', leftValue: 'tanh', rightValue: 'relu'});
const history = [];
const record = () => {
  const r = comparison.report();
  history.push({step:r.step,left:r.left.scores,right:r.right.scores});
};
const snapshot = () => ({format:'jianwei-comparison',formatVersion:1,engineVersion:Engine.version,
  controller:comparison.exportState(),history,selectedSide:'',metric:'valAccuracy',testExposureCount:0});
record(); comparison.step(3); record();
const output = path.join(__dirname,'../src/test/resources');
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(path.join(output,'comparison-exploring.json'), JSON.stringify(snapshot(),null,2)+'\n');
comparison.finalize('left');
const finalized=snapshot(); finalized.selectedSide='left'; finalized.testExposureCount=1;
fs.writeFileSync(path.join(output,'comparison-finalized.json'), JSON.stringify(finalized,null,2)+'\n');
console.log('Generated two versioned comparison fixtures from the JavaScript engine.');
