/* 两种序列模型共用的独立序列案例；按完整序列划分，窗口之间不共享观测。 */
(function (root, factory) {
  'use strict';
  var api = factory(typeof module === 'object' && module.exports ? require('../../model-core.js') : root.YUNModelCore);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.YUNSequenceData = api;
})(typeof window !== 'undefined' ? window : globalThis, function (Core) {
  'use strict';
  function create() {
    // 固定案例种子独立于网络初始化；模型更换种子时不会偷偷更换评价样本。
    var random = Core.seededRandom(73421);
    var splits = {train:[], validation:[], test:[]};
    for (var index = 0; index < 60; index += 1) {
      var phase = random() * Math.PI * 2;
      var frequency = .16 + random() * .30;
      var amplitude = .55 + random() * .35;
      var offset = (random() - .5) * .2;
      var trend = (random() - .5) * .04;
      var values = Array.from({length:7}, function (_, time) {
        return amplitude * Math.sin(phase + time * frequency) + offset + trend * time;
      });
      var split = index < 36 ? 'train' : index < 48 ? 'validation' : 'test';
      splits[split].push({id:'sine-group-' + index, groupId:index, x:values.slice(0,6), y:values[6]});
    }
    return splits;
  }
  function checkInput(input) {
    if (!Array.isArray(input) || input.length !== 6 || Array.from(input).some(function (x) {return typeof x !== 'number' || !Number.isFinite(x);})) {
      throw new Error('序列模型要求 6 个有限数值，按时间先后排列；每个时间步为一个特征。');
    }
  }
  return {create:create, checkInput:checkInput, version:'independent-sine-v1', length:6};
});
