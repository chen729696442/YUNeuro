# Jianwei · Neural Network Lab

[中文说明](README.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

A public, interactive neural-network exploration project. The current runnable prototype uses **Vue 2 and JavaScript computation in the browser**. Java services and a database are deferred to a later phase.

## Run locally

Tested with Node.js **24.19.0**; Node 24 is recommended. Application startup requires no package installation and no CDN access.

```sh
git clone https://gitee.com/xiao-qi729696442/chySDXX.git
cd chySDXX
node prototype/server.mjs
```

Open <http://127.0.0.1:5173/>. This server binds to localhost and is intended for local preview.

## Implemented

- A small MLP with real classification/regression training and parameter inspection.
- Separate training, validation and test partitions; final testing freezes the experiment.
- Activation functions, loss functions and numerical backpropagation inspection.
- Seven guided cases and single-factor comparisons.
- A simplified parallel-plate flow solver and a neural surrogate workflow, grouped by operating condition.
- Browser-local experiment snapshots, JSON import/export and 90%–150% font settings.

CNN, RNN and Transformer currently have structural explanations only. The CFD example does not establish complex-flow or shock prediction capabilities. No learning-outcome study has been conducted.

## Checks

Numerical checks need only Node:

```sh
node scripts/check.cjs
```

UI checks require development dependencies (`npm ci`), installed Google Chrome and the local server running:

```sh
node scripts/check.cjs --ui
```

See the Chinese [getting-started guide](docs/GETTING_STARTED.md), [architecture](docs/ARCHITECTURE.md), [review checklist](docs/REVIEW_CHECKLIST.md) and [scope history](docs/PROJECT_HISTORY.md). Documentation currently focuses on Chinese users.

## License

[MIT](LICENSE), retaining the original repository attribution. Vue is distributed under its own MIT notice; see [third-party notices](prototype/THIRD_PARTY_NOTICES.md).
