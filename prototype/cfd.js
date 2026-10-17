/* Reduced parallel-plate laminar flow: real finite-difference solve, no measured data. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFDFlow = api;
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var H = 0.02; // plate separation, m
  var MU = 0.01; // dynamic viscosity, Pa s
  var RHO = 1000; // density, kg/m^3; cancels from this fully developed steady ODE
  var GREF = 1; // positive streamwise pressure drop -dp/dx, Pa/m
  var UREF = GREF * H * H / (8 * MU); // reference centreline velocity, m/s
  var SOURCE = '简化平行板层流中心差分数值解，非通用CFD/实验测量';
  var DATA_VERSION = 'parallel-plate-fdm-v1';
  var SPLIT_VERSION = 'group-8-2-2-v1';
  var SOURCE_URLS = [
    'https://mfix.netl.doe.gov/doc/vvuq-manual/main/html/fluid/fld-01.html',
    'https://ocw.mit.edu/courses/2-25-advanced-fluid-mechanics-fall-2013/1a114d602956fa0dd328155f9b45f93d_MIT2_25F13_Couet_and_Pois.pdf',
    'https://www.grc.nasa.gov/www/wind/valid/tutorial/verassess.html',
    'https://www.grc.nasa.gov/www/wind/valid/tutorial/valassess.html'
  ];
  var VERIFICATION_NOTE = '解析解为二次函数，在本均匀网格的中心差分上几乎精确，误差主要为浮点舍入；本案例未验证网格收敛阶，也未进行实验验证。';

  function randomGenerator(seed) {
    var state = seed >>> 0;
    return function () {
      state = (state + 0x6D2B79F5) | 0;
      var value = Math.imul(state ^ (state >>> 15), 1 | state);
      value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Thomas elimination operates on copies so the assembled system remains inspectable.
  function thomas(lower, diagonal, upper, rhs) {
    var count = diagonal.length;
    var modifiedDiagonal = diagonal.slice();
    var modifiedRhs = rhs.slice();
    var solution = new Array(count);
    var index;
    for (index = 1; index < count; index += 1) {
      var factor = lower[index - 1] / modifiedDiagonal[index - 1];
      modifiedDiagonal[index] -= factor * upper[index - 1];
      modifiedRhs[index] -= factor * modifiedRhs[index - 1];
    }
    solution[count - 1] = modifiedRhs[count - 1] / modifiedDiagonal[count - 1];
    for (index = count - 2; index >= 0; index -= 1) {
      solution[index] = (modifiedRhs[index] - upper[index] * solution[index + 1]) / modifiedDiagonal[index];
    }
    return solution;
  }

  function solveProfile(options) {
    options = options || {};
    var gradient = options.gradient === undefined ? GREF : options.gradient;
    var nodes = options.nodes === undefined ? 21 : options.nodes;
    if (typeof gradient !== 'number' || !Number.isFinite(gradient) || Math.abs(gradient) > 1e8) {
      throw new RangeError('gradient must be a finite number with magnitude <= 1e8 Pa/m');
    }
    if (!Number.isInteger(nodes) || nodes < 3 || nodes > 4097) {
      throw new RangeError('nodes must be an integer from 3 to 4097');
    }

    // mu*u'' = -G; no-slip walls u(0)=u(H)=0.
    // Uniform-grid stencil: -u[i-1]+2*u[i]-u[i+1] = G*dy^2/mu.
    var spacing = H / (nodes - 1);
    var interiorCount = nodes - 2;
    var lower = new Array(interiorCount - 1).fill(-1);
    var diagonal = new Array(interiorCount).fill(2);
    var upper = new Array(interiorCount - 1).fill(-1);
    var rhs = new Array(interiorCount).fill(gradient * spacing * spacing / MU);
    var interiorVelocity = thomas(lower, diagonal, upper, rhs);
    var positions = new Array(nodes);
    var velocity = [0].concat(interiorVelocity, [0]);
    var analytic = new Array(nodes);
    var maxResidual = 0;
    var maxLinearResidual = 0;
    var maxError = 0;
    for (var index = 0; index < nodes; index += 1) {
      positions[index] = index === nodes - 1 ? H : index * spacing;
      // Reference only: never used to generate the numerical velocity or data labels.
      analytic[index] = gradient * positions[index] * (H - positions[index]) / (2 * MU);
      maxError = Math.max(maxError, Math.abs(velocity[index] - analytic[index]));
      if (index > 0 && index < nodes - 1) {
        var stencil = velocity[index - 1] - 2 * velocity[index] + velocity[index + 1];
        maxResidual = Math.max(maxResidual, Math.abs(MU * stencil / (spacing * spacing) + gradient));
        maxLinearResidual = Math.max(maxLinearResidual, Math.abs(-stencil - rhs[index - 1]));
      }
    }
    var boundaryError = Math.max(Math.abs(velocity[0]), Math.abs(velocity[nodes - 1]));
    return {
      positions: positions,
      velocity: velocity,
      analytic: analytic,
      gradient: gradient,
      nodes: nodes,
      spacing: spacing,
      H: H,
      mu: MU,
      rho: RHO,
      maxResidual: maxResidual, // Pa/m, max |mu*D2(u)+G| over interior nodes
      maxLinearResidual: maxLinearResidual,
      maxError: maxError, // m/s, compared with the analytic reference
      boundaryError: boundaryError,
      method: 'central-difference-thomas',
      linearSystem: { lower: lower, diagonal: diagonal, upper: upper, rhs: rhs, solution: interiorVelocity },
      source: SOURCE,
      verificationNote: VERIFICATION_NOTE
    };
  }

  function generateDataset(options) {
    options = options || {};
    var seed = options.seed === undefined ? 42 : options.seed;
    if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) {
      throw new RangeError('seed must be an unsigned 32-bit integer');
    }
    var groupCount = 12;
    var nodes = 21;
    var shuffled = Array.from({ length: groupCount }, function (_, index) { return index; });
    // Randomness controls group allocation only. All flow data are deterministic solves.
    var random = randomGenerator(seed);
    for (var index = shuffled.length - 1; index > 0; index -= 1) {
      var other = Math.floor(random() * (index + 1));
      var temporary = shuffled[index];
      shuffled[index] = shuffled[other];
      shuffled[other] = temporary;
    }
    var assignment = {};
    shuffled.forEach(function (groupIndex, order) {
      assignment[groupIndex] = order < 8 ? 'train' : order < 10 ? 'validation' : 'test';
    });
    var splits = { train: [], validation: [], test: [] };
    var groupSplits = { train: [], validation: [], test: [] };
    var groups = [];
    var checks = [];
    var aggregate = { maxResidual: 0, maxLinearResidual: 0, maxError: 0, maxBoundaryError: 0 };
    for (var groupIndex = 0; groupIndex < groupCount; groupIndex += 1) {
      var groupId = 'g' + String(groupIndex).padStart(2, '0');
      var gradientRatio = 0.5 + groupIndex * 1.5 / 11;
      var gradient = gradientRatio * GREF;
      var profile = solveProfile({ gradient: gradient, nodes: nodes });
      var split = assignment[groupIndex];
      groupSplits[split].push(groupId);
      groups.push({
        id: groupId, groupId: groupId, gradient: gradient, gradientRatio: gradientRatio,
        split: split, sampleCount: nodes
      });
      for (var node = 0; node < nodes; node += 1) {
        splits[split].push({
          id: groupId + '-n' + String(node).padStart(2, '0'),
          groupId: groupId,
          x: [2 * profile.positions[node] / H - 1, (gradientRatio - 1.25) / 0.75],
          y: profile.velocity[node] / UREF
        });
      }
      checks.push({
        groupId: groupId, maxResidual: profile.maxResidual, maxLinearResidual: profile.maxLinearResidual,
        maxError: profile.maxError, boundaryError: profile.boundaryError
      });
      aggregate.maxResidual = Math.max(aggregate.maxResidual, profile.maxResidual);
      aggregate.maxLinearResidual = Math.max(aggregate.maxLinearResidual, profile.maxLinearResidual);
      aggregate.maxError = Math.max(aggregate.maxError, profile.maxError);
      aggregate.maxBoundaryError = Math.max(aggregate.maxBoundaryError, profile.boundaryError);
    }
    var metadata = {
      name: '平行板稳态层流代理回归',
      task: 'regression',
      source: SOURCE,
      dataVersion: DATA_VERSION,
      splitVersion: SPLIT_VERSION,
      seed: seed,
      physicalParameters: {
        H: H, mu: MU, rho: RHO,
        units: { H: 'm', mu: 'Pa s', rho: 'kg/m^3', gradient: 'Pa/m', velocity: 'm/s' },
        assumptions: ['steady', 'incompressible', 'Newtonian', 'laminar', 'fully developed', 'stationary no-slip walls', 'negligible gravity'],
        equation: "mu * d2u/dy2 = -G; G = -dp/dx",
        boundaryConditions: 'u(0) = u(H) = 0',
        analyticReference: 'u(y) = G*y*(H-y)/(2*mu)'
      },
      scales: {
        Gref: GREF, Uref: UREF, eta: '2*y/H - 1', q: '(G/Gref - 1.25)/0.75',
        target: 'u/Uref', fit: 'none',
        policy: '事先定义的物理尺度；不使用训练、验证或测试数据拟合归一化参数'
      },
      inputFeatures: ['eta', 'q'],
      target: 'dimensionlessVelocity',
      method: 'central-difference-thomas',
      nodesPerGroup: nodes,
      groupCount: groupCount,
      counts: { train: splits.train.length, validation: splits.validation.length, test: splits.test.length, total: groupCount * nodes },
      groups: groups,
      groupSplits: groupSplits,
      splitPolicy: '按压力梯度工况分组，seed确定性打乱后分为8/2/2组；同一工况全部节点只属于一个集合',
      validation: {
        kind: 'numerical-verification-only',
        passed: aggregate.maxResidual < 1e-9 && aggregate.maxError < 1e-12 && aggregate.maxBoundaryError === 0,
        maxResidual: aggregate.maxResidual,
        residualUnit: 'Pa/m',
        maxLinearResidual: aggregate.maxLinearResidual,
        maxError: aggregate.maxError,
        errorUnit: 'm/s',
        maxBoundaryError: aggregate.maxBoundaryError,
        perGroup: checks,
        note: VERIFICATION_NOTE,
        experimentalValidation: false,
        observedConvergenceOrder: null
      },
      sourceUrls: SOURCE_URLS.slice(),
      sources: [
        { title: 'DOE NETL MFiX: steady 2D Poiseuille equations and analytic reference', url: SOURCE_URLS[0], role: 'physics-and-analytic-reference' },
        { title: 'MIT OpenCourseWare: plane Poiseuille flow and reference maximum velocity', url: SOURCE_URLS[1], role: 'physical-scales' },
        { title: 'NASA: Verification Assessment', url: SOURCE_URLS[2], role: 'verification-scope' },
        { title: 'NASA: Validation Assessment', url: SOURCE_URLS[3], role: 'verification-vs-experimental-validation' }
      ],
      limitations: [
        '仅为充分发展平行板稳态层流的简化一维模型，不是通用CFD求解器或实验测量数据。',
        '只在固定板间距、黏度、密度和给定压力梯度范围内演示代理回归；不代表复杂流动预测能力。',
        VERIFICATION_NOTE
      ]
    };
    return { splits: splits, metadata: metadata };
  }

  return {
    solveProfile: solveProfile,
    generateDataset: generateDataset,
    dataVersion: DATA_VERSION,
    splitVersion: SPLIT_VERSION
  };
});
