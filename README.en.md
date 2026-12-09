# YUNeuro · Neural Network Lab

[中文说明](README.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

**YUNeuro** combines **YUN**, the pinyin of “运”, with **Neuro**, referring to neural networks.

**[Try YUNeuro online](https://chen729696442.github.io/YUNeuro/)** · [Open the model workbench](https://chen729696442.github.io/YUNeuro/#models) · Browser-side training and local saves, without signing in.

## Description

An open-source neural-network visualization lab for public self-directed learning, using interactive small-network training to show network structure, forward computation, backpropagation and parameter changes.

## Target users

- **Deep-learning beginners:** undergraduates with basic mathematics who want to inspect neurons, activation functions, loss functions and gradient updates through actual values.
- **Independent learners:** members of the public exploring relationships between network settings and training results through cases and controlled comparisons.
- **Open-source contributors:** developers extending visualizations, learning cases or experiment archives.

## Current status

**Version 0.3.1 is released, runs locally and remains under active development.** Implemented features include small-MLP classification and regression, numerical forward/backward inspection, seven learning cases, single-factor comparisons, a simplified CFD surrogate workflow, local files, personal cloud archives and revocable read-only sharing. See “Implemented and limited” below for details.

**Unreleased development addition:** one model workbench for actual browser-side training of small MLP, CNN, LSTM, Transformer and parallel-plate PINN models, with 2D/rotatable 3D structures, real tensor observations, checkpoint switching and frozen final evaluation. Run `npm start`, then open [the workbench](http://127.0.0.1:5173/#models). Its IndexedDB/JSON archives are separate from the existing cloud formats. These are small built-in cases; a 3D structure layout does not provide 3D flow solving. See [plugin documentation](docs/MODEL_PLUGINS.md).

The graph now encodes response magnitude continuously and offers a same-sample update difference view. Node color/size and numeric edge widths follow real values; switching samples clears the comparison baseline. Topology normally stays fixed during training. Run `npm run test:models:graph` for the dedicated browser checks.

The observation panel lists every training sample and provides previous/next controls. Applying a new configuration to the same model keeps the selected index when valid, while rebuilding the training state. An out-of-range index returns to sample #1 with a notice. A changed dataset configuration may assign different data to the same index. Sample selection is saved in checkpoint and JSON views. Run `npm run test:models:samples` for regression checks.

Tensor heatmaps have independent current-value and same-sample update-difference modes. Small matrices show four decimal places or scientific notation; clicking a cell or using arrow keys reveals more significant digits for its current, pre-update and difference values. Current-value colors use a fixed monotonic scale, while differences use the maximum absolute change in that tensor for the update. The CNN uses non-overlapping 2×2 average pooling with stride 2, reducing a 6×6 feature map to 3×3. Its graph nodes show channel means, which this pooling preserves; equal means do not imply equal spatial outputs. Run `npm run test:models:tensors` for the browser checks.

The CNN now links input pixels, shared kernel parameters, activated feature maps and pooling outputs in one view. Selecting a feature reveals its 3×3 input region, nine products, bias and actual Tanh output; selecting a pooled value highlights its four sources. Classification results include both class probabilities and the target class. The toolbar separates the observed sample from the actual next/previous training batch. Model-specific axis titles distinguish LSTM time steps from network depth.

CNN, LSTM and Transformer SGD sessions can replay the latest actual update, including its batch loss, raw gradient, clipping scale and parameter update. Playback is read-only; pause continuous training before inspecting a record. Records remain in memory and are cleared when changing samples/models, creating a new experiment or restoring an archive. MLP and PINN are not connected to this replay in this batch. Run `npm run test:models:explanation` for the dedicated browser checks.

**Technology:** Vue 2 and browser-side JavaScript training, with **Java 21, Spring Boot 4.1.1 and MySQL** for personal archives. Learning, training and local JSON files remain available without an account. Signed-in users can save and restore workbench and comparison experiments and create read-only shares. The server handles storage and access control; it does not train networks.

The rename retains the `jianwei-experiment` / `jianwei-comparison` JSON formats, browser storage keys, database names and internal identifiers for compatibility with existing experiments, font settings and cloud archives. No data migration is required for this rename.

The **static public demo is live on [GitHub Pages](https://chen729696442.github.io/YUNeuro/)**, including the development model workbench, linked CNN calculations and update replay. Accounts, cloud archives and sharing are disabled. On 2026-12-09, a fresh Chrome session with proxies explicitly disabled passed all 16 model UI and 17 explanation checks against the production URL. All 39 public files matched the verified artifact contents, allowing Windows/Linux line-ending conversion; HTTP 200, zero automatic API requests, mobile layout and custom 404 were also verified. Other devices and networks still require validation. Build with `npm run build:github-pages`; see the [GitHub deployment guide (Chinese)](docs/GITHUB_PAGES.md). The [older Cloudflare URL](https://yuneuro.729696442.workers.dev/) remains available through the tested proxy path but timed out on the current direct connection; its history is in the [Cloudflare guide](docs/CLOUDFLARE_PAGES.md).

In released v0.3.1, CNN, RNN and Transformer provide structural explanations only; the development addition above supplies real training in a separate workbench. Pushing GitHub `master` triggers Pages deployment; pushing only Gitee does not, and Cloudflare still needs a separate upload. Full Java/MySQL public deployment remains incomplete. CFD and PINN cases are limited to steady parallel-plate flow with fixed physical conditions. See the [roadmap](docs/ROADMAP.md).

Release notes: [0.2.0 frontend](docs/releases/0.2.0.md), [0.3.0 archives and sharing](docs/releases/0.3.0.md), [0.3.1 maintenance](docs/releases/0.3.1.md). All three are published on [Gitee Releases](https://gitee.com/xiao-qi729696442/chySDXX/releases). Existing databases need the explicit comment-checksum upgrade described in the maintenance release.

[Defense notes (Chinese)](docs/DEFENSE.md) explain the common model contract, its relation to Java interface design, the implemented backend responsibilities and current limits.

## Run locally

Clone the [Gitee repository](https://gitee.com/xiao-qi729696442/chySDXX) and enter its root. On Windows x64 with PowerShell 7:

```powershell
pwsh -File scripts/setup-local.ps1
pwsh -File scripts/start-local.ps1
```

Setup installs project-local JDK 21, Maven and MySQL in ignored `.local/`, without a Windows service or global PATH changes. MySQL uses localhost port **3307**, with separate `jianwei` and `jianwei_test` databases. Initial downloads/builds need network access. Open [http://127.0.0.1:8080/](http://127.0.0.1:8080/); Java serves the page and API.

Use `start-local.ps1 -SkipBuild` only when reusing an existing build. `stop-local.ps1` stops Java; add `-StopMysql` to shut down the project database. Stopping retains archives. Keep `.local/` private and preserve its data. Manual configuration is described in [backend documentation](docs/BACKEND.md).

For browser-only exploration with Node.js 24:

```sh
node prototype/server.mjs
```

Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/). Local training needs no npm installation, Java or database. `/api` proxies to localhost port 8080. Cloud operations report backend unavailability explicitly; local calculations and JSON files remain usable.

## Implemented and limited

- Real small-MLP classification/regression, parameter inspection, activation/loss functions and numerical backpropagation.
- Separate train/validation/test partitions; final testing freezes experiments.
- Seven cases, single-factor comparisons and a simplified parallel-plate flow surrogate workflow grouped by operating condition.
- Browser-local workbench snapshots, JSON files and 90%–150% font settings.
- Registration/login/logout; workbench and comparison archive snapshots preserving weights, histories and frozen state.
- Anonymous read-only sharing; signed-in visitors can copy archives, and owners can revoke links or delete archives.

Archives are immutable snapshots: saving later training creates a new archive instead of overwriting an existing one. Shares retain the saved content. Revocation cannot recover downloaded copies.

`source: browser-reported` identifies uploaded results. Shape/range and ownership checks do **not** independently reproduce training or certify authenticity. The development models remain limited to the small built-in tasks described above. The CFD example does not establish complex-flow or shock prediction capability; no learning-outcome study has been conducted.

The static demo has public HTTPS access. Full Java/MySQL public deployment, password/email recovery, rate limiting, multi-instance sessions and automatic database backups are not implemented. This release does not claim production readiness for the complete service.

## Checks

```sh
node scripts/check.cjs
node prototype/verify-comparison-state.cjs
```

UI checks need `npm ci`, installed Google Chrome and a running page server:

```sh
node scripts/check.cjs --ui
```

Real HTTP checks use the isolated test database:

```powershell
pwsh -File scripts/start-local.ps1 -TestDatabase -Port 8081
node scripts/verify-backend.cjs
```

The script creates random accounts without clearing data and retains one archive for a restart check. See the [0.3.0 record](docs/releases/0.3.0.md) for the full regression and fresh-source installation results, and the [0.3.1 record](docs/releases/0.3.1.md) for the comment-maintenance and release-preparation checks, including checks not repeated in each batch.

See [getting started](docs/GETTING_STARTED.md), [architecture](docs/ARCHITECTURE.md), [review checklist](docs/REVIEW_CHECKLIST.md) and [scope history](docs/PROJECT_HISTORY.md). Detailed documentation focuses on Chinese readers. Substantial updates include a changelog, verification and a commit pushed to Gitee, followed by a remote-state check.

Project-owned explanatory comments now use Chinese; upstream copyright and license text remain intact. See the [proposed roadmap](docs/ROADMAP.md) for unimplemented priorities. Existing installations need the explicit [V2 comment-checksum upgrade](docs/BACKEND.md#2026-10-17-中文注释维护的旧库升级) before starting this maintenance update; fresh installations need no repair.

## License

[MIT](LICENSE), preserving original attribution and [third-party notices](prototype/THIRD_PARTY_NOTICES.md).
