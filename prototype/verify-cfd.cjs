'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const CFDFlow = require('./cfd.js');

function close(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} differs from ${expected} by more than ${tolerance}`);
}

// Independent pivoted dense elimination checks the assembled tridiagonal system.
function solveDense(system) {
  const n = system.diagonal.length;
  const matrix = Array.from({ length: n }, (_, row) => {
    const values = new Array(n + 1).fill(0);
    values[row] = system.diagonal[row];
    if (row > 0) values[row - 1] = system.lower[row - 1];
    if (row < n - 1) values[row + 1] = system.upper[row];
    values[n] = system.rhs[row];
    return values;
  });
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) pivot = row;
    }
    [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
    assert.ok(Math.abs(matrix[column][column]) > 1e-14);
    for (let row = column + 1; row < n; row += 1) {
      const factor = matrix[row][column] / matrix[column][column];
      for (let entry = column; entry <= n; entry += 1) matrix[row][entry] -= factor * matrix[column][entry];
    }
  }
  const result = new Array(n);
  for (let row = n - 1; row >= 0; row -= 1) {
    let value = matrix[row][n];
    for (let column = row + 1; column < n; column += 1) value -= matrix[row][column] * result[column];
    result[row] = value / matrix[row][row];
  }
  return result;
}

for (const gradient of [-0.4, 0, 0.5, 1, 2]) {
  for (const nodes of [3, 8, 21, 41]) {
    const profile = CFDFlow.solveProfile({ gradient, nodes });
    assert.equal(profile.method, 'central-difference-thomas');
    assert.equal(profile.velocity[0], 0);
    assert.equal(profile.velocity[nodes - 1], 0);
    assert.equal(profile.positions[nodes - 1], 0.02);
    const independent = solveDense(profile.linearSystem);
    for (let index = 1; index < nodes - 1; index += 1) {
      const y = profile.positions[index];
      close(profile.velocity[index], independent[index - 1], 2e-15, 'Thomas vs independent elimination');
      close(profile.velocity[index], gradient * y * (0.02 - y) / (2 * 0.01), 2e-15, 'analytic reference');
      const stencil = (profile.velocity[index - 1] - 2 * profile.velocity[index] + profile.velocity[index + 1]) / profile.spacing ** 2;
      close(0.01 * stencil, -gradient, 1e-10, 'mu*D2(u) = -G');
      close(profile.linearSystem.rhs[index - 1], gradient * profile.spacing ** 2 / 0.01, 1e-20, 'assembled forcing');
    }
    assert.ok(profile.maxResidual < 1e-10);
    assert.ok(profile.maxLinearResidual < 1e-15);
    assert.ok(profile.maxError < 2e-15);
    assert.match(profile.verificationNote, /二次函数/);
  }
}

assert.throws(() => CFDFlow.solveProfile({ gradient: NaN }), RangeError);
assert.throws(() => CFDFlow.solveProfile({ nodes: 2 }), RangeError);
assert.throws(() => CFDFlow.solveProfile({ nodes: 4.5 }), RangeError);
assert.throws(() => CFDFlow.generateDataset({ seed: -1 }), RangeError);

const first = CFDFlow.generateDataset({ seed: 42 });
assert.deepEqual(first, CFDFlow.generateDataset({ seed: 42 }), 'same seed must reproduce all data and metadata');
assert.deepEqual(first, CFDFlow.generateDataset(), 'default seed is 42');
assert.notDeepEqual(first.metadata.groupSplits, CFDFlow.generateDataset({ seed: 43 }).metadata.groupSplits,
  'seed changes only group allocation');
assert.deepEqual(first.metadata.counts, { train: 168, validation: 42, test: 42, total: 252 });
assert.equal(first.metadata.physicalParameters.H, 0.02);
assert.equal(first.metadata.physicalParameters.mu, 0.01);
assert.equal(first.metadata.physicalParameters.rho, 1000);
assert.equal(first.metadata.scales.Gref, 1);
close(first.metadata.scales.Uref, 0.005, 1e-18, 'physical velocity scale');
assert.equal(first.metadata.scales.fit, 'none');
assert.equal(first.metadata.dataVersion, CFDFlow.dataVersion);
assert.equal(first.metadata.splitVersion, CFDFlow.splitVersion);
assert.equal(first.metadata.validation.passed, true);
assert.equal(first.metadata.validation.experimentalValidation, false);
assert.equal(first.metadata.validation.observedConvergenceOrder, null);
assert.match(first.metadata.source, /非通用CFD\/实验测量/);
assert.ok(first.metadata.sourceUrls.some(url => url.includes('mfix.netl.doe.gov')));
assert.ok(first.metadata.sourceUrls.some(url => url.includes('nasa.gov')));

const seenGroups = new Set();
const seenSamples = new Set();
const allById = {};
for (const [split, expectedGroups] of [['train', 8], ['validation', 2], ['test', 2]]) {
  const splitGroups = new Set(first.splits[split].map(sample => sample.groupId));
  assert.equal(splitGroups.size, expectedGroups);
  assert.deepEqual([...splitGroups], first.metadata.groupSplits[split]);
  for (const groupId of splitGroups) {
    assert.ok(!seenGroups.has(groupId), `group leakage: ${groupId}`);
    seenGroups.add(groupId);
    const group = first.metadata.groups.find(item => item.id === groupId);
    assert.equal(group.split, split);
    assert.equal(group.sampleCount, 21);
    const numericalProfile = CFDFlow.solveProfile({ gradient: group.gradient, nodes: 21 });
    const samples = first.splits[split].filter(sample => sample.groupId === groupId);
    assert.equal(samples.length, 21);
    samples.forEach((sample, index) => {
      assert.ok(!seenSamples.has(sample.id), `duplicate sample: ${sample.id}`);
      seenSamples.add(sample.id);
      assert.equal(sample.x.length, 2);
      close(sample.x[0], 2 * numericalProfile.positions[index] / 0.02 - 1, 1e-15, 'eta');
      close(sample.x[1], (group.gradient / 1 - 1.25) / 0.75, 1e-15, 'q');
      assert.equal(sample.y, numericalProfile.velocity[index] / 0.005,
        'dataset target must come from the numerical solve');
      allById[sample.id] = { x: sample.x, y: sample.y };
    });
  }
}
assert.equal(seenGroups.size, 12);
assert.equal(seenSamples.size, 252);
first.metadata.groups.forEach((group, index) => close(group.gradient / 1, 0.5 + index * 1.5 / 11, 1e-15, 'gradient sweep'));
for (const samples of Object.values(CFDFlow.generateDataset({ seed: 43 }).splits)) {
  for (const sample of samples) assert.deepEqual({ x: sample.x, y: sample.y }, allById[sample.id], 'seed cannot alter numerical labels');
}

// Verify browser export and forbid unseeded randomness even when generating data.
const source = fs.readFileSync(path.join(__dirname, 'cfd.js'), 'utf8');
const browserMath = Object.create(Math);
browserMath.random = () => { throw new Error('unseeded randomness is forbidden'); };
const browser = { window: {}, Math: browserMath };
vm.runInNewContext(source, browser, { filename: 'cfd.js' });
assert.equal(typeof browser.window.CFDFlow.solveProfile, 'function');
assert.equal(JSON.stringify(browser.window.CFDFlow.generateDataset({ seed: 42 })), JSON.stringify(first));

console.log('CFD checks passed: independent linear solve, equations, boundaries, physical scales, 8/2/2 grouped split, deterministic numerical labels and browser/CommonJS exports.');
console.log(`Max residual: ${first.metadata.validation.maxResidual} Pa/m; max analytic error: ${first.metadata.validation.maxError} m/s.`);
