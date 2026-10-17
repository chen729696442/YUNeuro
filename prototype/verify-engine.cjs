'use strict';

// Run from any directory: node /absolute/path/to/prototype/verify-engine.cjs
const assert = require('node:assert/strict');
const NeuroEngine = require('./engine.js');
const epsilon = 1e-6;
const report = { finiteDifference: [], training: [], splits: [], isolation: [], finalization: [] };

for (const activation of ['tanh', 'relu', 'sigmoid']) {
  const model = NeuroEngine.create({ activation, seed: 42 });
  const twin = NeuroEngine.create({ activation, seed: 42 });
  assert.deepEqual(model.weights, twin.weights, 'Seeded initialization must be deterministic.');
  assert.deepEqual(model.data, twin.data, 'Seeded datasets must be deterministic.');
  assert.equal(model.data.length, 96);
  assert(model.data.every(sample => sample.x.length === 2 &&
    sample.x.every(value => value >= -1 && value <= 1) &&
    (sample.y === 0 || sample.y === 1)));
  assert.deepEqual(model.layers, [2, 4, 3, 1]);

  const parametersBefore = JSON.stringify([model.weights, model.biases]);
  let maxError = 0;
  let checked = 0;
  let samples = 0;

  for (let index = 0; index < model.data.length && samples < 3; index += 1) {
    const trace = model.trace(index);
    // Central differences are inappropriate at ReLU's non-differentiable zero.
    if (activation === 'relu' && trace.zs.slice(0, -1).some(layer =>
      layer.some(value => Math.abs(value) < 1e-5))) continue;
    samples += 1;

    for (let layer = 0; layer < model.weights.length; layer += 1) {
      for (let neuron = 0; neuron < model.weights[layer].length; neuron += 1) {
        for (let input = 0; input < model.weights[layer][neuron].length; input += 1) {
          const original = model.weights[layer][neuron][input];
          model.weights[layer][neuron][input] = original + epsilon;
          const plus = model.trace(index).loss;
          model.weights[layer][neuron][input] = original - epsilon;
          const minus = model.trace(index).loss;
          model.weights[layer][neuron][input] = original;
          const numerical = (plus - minus) / (2 * epsilon);
          maxError = Math.max(maxError, Math.abs(numerical - trace.gradWeights[layer][neuron][input]));
          checked += 1;
        }

        const original = model.biases[layer][neuron];
        model.biases[layer][neuron] = original + epsilon;
        const plus = model.trace(index).loss;
        model.biases[layer][neuron] = original - epsilon;
        const minus = model.trace(index).loss;
        model.biases[layer][neuron] = original;
        const numerical = (plus - minus) / (2 * epsilon);
        maxError = Math.max(maxError, Math.abs(numerical - trace.gradBiases[layer][neuron]));
        checked += 1;
      }
    }
  }

  assert.equal(samples, 3, 'Three differentiable samples must be checked.');
  assert(maxError < 1e-7, `${activation}: finite-difference error ${maxError}`);
  assert.equal(JSON.stringify([model.weights, model.biases]), parametersBefore,
    'Tracing must leave parameters unchanged.');
  assert.equal(model.stepCount, 0, 'Tracing must not advance training.');

  const traces = model.data.map((_, index) => model.trace(index));
  const oldWeights = JSON.parse(JSON.stringify(model.weights));
  const oldBiases = JSON.parse(JSON.stringify(model.biases));
  const measured = model.step();

  for (let layer = 0; layer < model.weights.length; layer += 1) {
    for (let neuron = 0; neuron < model.weights[layer].length; neuron += 1) {
      const meanBias = traces.reduce((sum, trace) =>
        sum + trace.gradBiases[layer][neuron] / model.data.length, 0);
      const expectedBias = oldBiases[layer][neuron] - model.learningRate * meanBias;
      assert(Math.abs(model.biases[layer][neuron] - expectedBias) < 1e-14,
        'SGD bias updates must use the batch mean gradient.');

      for (let input = 0; input < model.weights[layer][neuron].length; input += 1) {
        const meanWeight = traces.reduce((sum, trace) =>
          sum + trace.gradWeights[layer][neuron][input] / model.data.length, 0);
        const expectedWeight = oldWeights[layer][neuron][input] - model.learningRate * meanWeight;
        assert(Math.abs(model.weights[layer][neuron][input] - expectedWeight) < 1e-14,
          'SGD weight updates must use the batch mean gradient.');
      }
    }
  }

  assert.deepEqual(measured, model.metrics(), 'step() must report post-update metrics.');
  report.finiteDifference.push({ activation, checked, maxAbsoluteError: maxError });
}

for (const dataset of ['circle', 'xor', 'spiral']) {
  const model = NeuroEngine.create({ dataset, activation: 'tanh', seed: 42 });
  if (dataset === 'xor') {
    for (const sample of model.data) {
      assert.equal(sample.y, Number((sample.x[0] > 0) !== (sample.x[1] > 0)),
        'XOR labels must be 1 exactly when the two feature signs differ.');
    }
  }
  const initial = model.metrics();
  for (let step = 0; step < 1600; step += 1) model.step();
  const final = model.metrics();
  assert(final.loss < initial.loss, `${dataset}: training must reduce loss.`);
  report.training.push({ dataset, initial, final });
}

// Every generated observation belongs to exactly one deterministic split.
for (const dataset of ['circle', 'xor', 'spiral', 'regression', 'outliers']) {
  const model = NeuroEngine.create({ dataset, seed: 42 });
  const twin = NeuroEngine.create({ dataset, seed: 42, activation: 'relu', learningRate: 0.03,
    loss: model.task === 'classification' ? 'bce' : 'mae' });
  assert.strictEqual(model.data, model.splits.train);
  assert.deepEqual(model.splits, twin.splits, 'Activation/loss/LR must not change observations or split assignments.');
  assert.deepEqual(model.weights, twin.weights, 'Activation/loss/LR must not change initial parameters.');
  assert.deepEqual(model.biases, twin.biases);
  const all = Object.values(model.splits).flat();
  assert.equal(all.length, 160);
  assert.equal(new Set(all.map(sample => sample.id)).size, 160, 'Split IDs must be exhaustive and disjoint.');
  assert.deepEqual(Object.values(model.splits).map(split => split.length), [96, 32, 32]);
  if (model.task === 'classification') {
    for (const split of Object.values(model.splits)) {
      assert.equal(split.filter(sample => sample.y === 1).length, split.length / 2, 'Classification splits must preserve class balance.');
    }
  } else {
    assert(all.every(sample => sample.x[1] === 0), 'Synthetic regression has one varying feature.');
  }
  if (dataset === 'outliers') assert.equal(all.filter(sample => sample.isOutlier).length, 8);
  report.splits.push({ dataset, counts: model.splitInfo.counts, stratified: model.splitInfo.stratified });

  // Modifying held-out observations must not change even one training update.
  const altered = NeuroEngine.create({ dataset, seed: 42 });
  for (const split of [altered.splits.validation, altered.splits.test]) {
    for (const sample of split) {
      sample.x[0] = -sample.x[0] * 0.75;
      sample.y = altered.task === 'classification' ? 1 - sample.y : sample.y + 10;
    }
  }
  model.step();
  altered.step();
  assert.deepEqual(model.weights, altered.weights, 'Held-out samples leaked into weight updates.');
  assert.deepEqual(model.biases, altered.biases, 'Held-out samples leaked into bias updates.');
  assert.deepEqual(model.metrics(), altered.metrics());
  report.isolation.push(dataset);
}

// Check both regression losses against every parameter, avoiding MAE's zero residual.
for (const loss of ['mse', 'mae']) {
  const model = NeuroEngine.create({ dataset: 'regression', hidden: [3], loss, seed: 42 });
  const before = JSON.stringify([model.weights, model.biases]);
  let maxError = 0;
  let checked = 0;
  for (const index of [0, 1, 2]) {
    const trace = model.trace(index);
    assert(Math.abs(trace.prediction - trace.sample.y) > 1e-4, 'MAE must be checked away from its kink.');
    for (let layer = 0; layer < model.weights.length; layer += 1) {
      for (let neuron = 0; neuron < model.weights[layer].length; neuron += 1) {
        for (let input = 0; input < model.weights[layer][neuron].length; input += 1) {
          const original = model.weights[layer][neuron][input];
          model.weights[layer][neuron][input] = original + epsilon;
          const plus = model.trace(index).loss;
          model.weights[layer][neuron][input] = original - epsilon;
          const minus = model.trace(index).loss;
          model.weights[layer][neuron][input] = original;
          maxError = Math.max(maxError, Math.abs((plus - minus) / (2 * epsilon) - trace.gradWeights[layer][neuron][input]));
          checked += 1;
        }
        const original = model.biases[layer][neuron];
        model.biases[layer][neuron] = original + epsilon;
        const plus = model.trace(index).loss;
        model.biases[layer][neuron] = original - epsilon;
        const minus = model.trace(index).loss;
        model.biases[layer][neuron] = original;
        maxError = Math.max(maxError, Math.abs((plus - minus) / (2 * epsilon) - trace.gradBiases[layer][neuron]));
        checked += 1;
      }
    }
  }
  assert(maxError < 1e-7, `${loss}: regression finite-difference error ${maxError}`);
  assert.equal(JSON.stringify([model.weights, model.biases]), before);
  assert.equal(model.metrics().accuracy, null);
  report.finiteDifference.push({ loss, checked, maxAbsoluteError: maxError });
}

for (const dataset of ['regression', 'outliers']) {
  for (const loss of ['mse', 'mae']) {
    const model = NeuroEngine.create({ dataset, loss, seed: 42 });
    const initial = model.metrics();
    for (let step = 0; step < 1200; step += 1) model.step();
    const final = model.metrics();
    assert(final.loss < initial.loss, `${dataset}/${loss}: training must reduce loss.`);
    assert(Number.isFinite(model.metrics('validation').rmse));
    report.training.push({ dataset, loss, initial, final });
  }
}

// CFD observations are split by whole physical condition, never by spatial node.
{
  const model = NeuroEngine.create({ dataset: 'cfd', seed: 42, loss: 'mse' });
  const altered = NeuroEngine.create({ dataset: 'cfd', seed: 42, loss: 'mse' });
  const comparison = NeuroEngine.create({ dataset: 'cfd', seed: 42, loss: 'mae', activation: 'relu', learningRate: 0.03 });
  assert.strictEqual(model.data, model.splits.train);
  assert.deepEqual(model.weights, comparison.weights);
  assert.deepEqual(model.splits, comparison.splits);
  assert.equal(model.outputActivation, 'linear');
  assert.deepEqual(Object.values(model.splits).map(split => split.length), [168, 42, 42]);
  assert.equal(new Set(Object.values(model.splits).flat().map(sample => sample.id)).size, 252);
  const groups = Object.values(model.splits).map(split => new Set(split.map(sample => sample.groupId)));
  assert.deepEqual(groups.map(group => group.size), [8, 2, 2]);
  assert.equal(new Set(groups.flatMap(group => [...group])).size, 12, 'CFD condition groups must not overlap across splits.');
  assert.equal(model.dataVersion, model.splitInfo.metadata.dataVersion);
  assert.equal(model.splitVersion, model.splitInfo.metadata.splitVersion);
  for (const split of [altered.splits.validation, altered.splits.test]) {
    for (const sample of split) { sample.x[0] *= -0.5; sample.y += 10; }
  }
  const initial = model.metrics();
  model.step();
  altered.step();
  assert.deepEqual(model.weights, altered.weights, 'CFD held-out observations leaked into training.');
  assert.deepEqual(model.biases, altered.biases);
  for (let step = 1; step < 1200; step += 1) model.step();
  const final = model.metrics();
  assert(final.loss < initial.loss, 'The CFD surrogate must learn from its training conditions.');
  assert(Number.isFinite(model.metrics('validation').rmse));
  report.splits.push({ dataset: 'cfd', counts: model.splitInfo.counts, groups: groups.map(group => group.size) });
  report.isolation.push('cfd');
  report.training.push({ dataset: 'cfd', loss: 'mse', initial, final });
}

for (const dataset of ['circle', 'regression', 'cfd']) {
  const model = NeuroEngine.create({ dataset, hidden: [], seed: 42 });
  assert.deepEqual(model.layers, [2, 1]);
  assert.equal(model.testMetrics, null, 'No test result may exist before finalization.');
  assert.throws(() => model.metrics('test'), /finalize/);
  model.step();
  const checkpoint = model.exportState();
  const resumed = NeuroEngine.create(checkpoint.config);
  resumed.loadState(checkpoint);
  assert.deepEqual(resumed.exportState(), checkpoint, 'A checkpoint must restore the exact trainable state.');
  const before = JSON.stringify([model.weights, model.biases]);
  const result = model.finalize();
  assert.equal(model.finalized, true);
  assert.strictEqual(model.testMetrics, result);
  assert.equal(JSON.stringify([model.weights, model.biases]), before, 'Evaluation must not modify parameters.');
  model.splits.test[0].y += 100;
  assert.strictEqual(model.finalize(), result, 'Repeated finalization must return the cached test result.');
  assert.throws(() => model.metrics('test'), /finalize/);
  assert.throws(() => model.step(), /finalized/);
  assert.throws(() => model.loadState(checkpoint), /finalized/);
  const finished = model.exportState();
  const restored = NeuroEngine.create(finished.config).loadState(finished);
  assert.equal(restored.finalized, true, 'Restoring a completed experiment must preserve the training lock.');
  assert.deepEqual(restored.finalize(), result);
  assert.throws(() => restored.step(), /finalized/);
  report.finalization.push(dataset);
}

assert.throws(() => NeuroEngine.create({ dataset: 'circle', loss: 'mse' }), /incompatible/);
assert.throws(() => NeuroEngine.create({ dataset: 'regression', loss: 'bce' }), /incompatible/);

const saturated = NeuroEngine.create({ hidden: [], seed: 42 });
for (const logitBias of [1000, -1000]) {
  saturated.biases[0][0] = logitBias;
  const trace = saturated.trace();
  assert(Number.isFinite(trace.loss), 'Extreme logits must produce a finite BCE loss.');
  assert(Number.isFinite(trace.deltas[0][0]), 'Extreme logits must produce a finite gradient.');
}

console.log('Engine verification passed.');
console.log(JSON.stringify(report, null, 2));
