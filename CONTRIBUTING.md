# 贡献指南

本项目接受缺陷修复、数值核验、交互改进、文档和案例贡献。当前使用 Vue 2 浏览器计算和 Java/MySQL 个人档案；账户不限制匿名探索。后端与权限修改还需验证真实数据库行为。

## 开发环境

建议使用 Node.js 24（当前已验证 24.19.0），以及现代浏览器。在仓库根目录运行：

```sh
node prototype/server.mjs
```

页面地址为 [http://127.0.0.1:5173/](http://127.0.0.1:5173/)。应用不依赖第三方 npm 运行包。安装了 npm 时也可执行 `npm start`；Windows PowerShell 如阻止 `npm.ps1`，可用 `npm.cmd`。

数值内核、CFD 和对照逻辑可以在 Node 中直接运行；不用为这些修改启动浏览器。文件职责见[架构文档](docs/ARCHITECTURE.md)。

完整 Java/MySQL 环境使用 `pwsh -File scripts/setup-local.ps1`、`pwsh -File scripts/start-local.ps1`，访问 8080。修改代码后先停止旧 Java 再重新构建；部署及本地凭据说明见[后端文档](docs/BACKEND.md)。

## 提交 Issue

报告缺陷时提供：

- 操作系统、浏览器、Node 版本，以及使用的提交或发布版本。
- 最小复现步骤、预期行为和实际行为；界面问题附截图及视口宽度、字号。
- 数值问题附数据集、结构、激活函数、损失、学习率、随机种子、步数，以及引擎/数据/划分版本；能复现时附实验 JSON。
- 相关控制台错误或测试输出。不要上传令牌、密码、本机私人路径、个人数据或不具有分发权的数据。

功能建议说明希望解决的具体使用问题、适用范围和验收方式。涉及新模型、新数据源或物理问题时，先明确支持边界与验证依据。

## 验证修改

根目录执行四套无需第三方依赖的核验：

```sh
npm test
```

没有 npm 或需要定位时，可分别运行：

```sh
node prototype/verify-engine.cjs
node prototype/verify-cfd.cjs
node prototype/verify-experiments.cjs
node prototype/verify-comparison-state.cjs
```

| 脚本 | 核验对象 |
| --- | --- |
| `verify-engine.cjs` | 有限差分梯度、损失、训练下降、独立划分、测试冻结、参数状态恢复 |
| `verify-cfd.cjs` | 方程与边界、解析参考、工况分组、数据和代理训练约定 |
| `verify-experiments.cjs` | 案例、单变量固定条件、同步训练、选择与最终评价约束 |
| `verify-comparison-state.cjs` | 对照精确恢复、继续训练一致、失败原子性、冻结缓存和曝光提醒 |

页面修改需要检查浏览器实际渲染。先安装锁文件对应的开发依赖，并确保本机已安装 Google Chrome：

```sh
npm ci
```

保持本地静态服务器运行，在另一终端执行：

```sh
npm run test:ui
```

该命令依次运行 `verify-ui.cjs` 与 `verify-font-size.cjs`，使用本机 Chrome，不会自动下载浏览器。测试服务默认为 `http://127.0.0.1:5173`，可用 `UI_BASE_URL` 指向另一个已运行的本项目服务。`verify-ui.cjs` 默认更新 `prototype/preview/` 中对应截图，设置 `UI_SCREENSHOTS=0` 可以关闭截图写入；若提交截图，确认它与本次功能一致且不含私人信息。

若浏览器环境不可用，提交时明确说明哪些测试没有运行及原因，不将“未执行”写成“通过”。纯文档修改检查链接、命令和功能描述；不要为了增加测试数量加入只复述实现的断言。

Java 修改运行 `mvn -f backend/pom.xml verify`；本机工具也可通过重新执行 `start-local.ps1` 构建。集成验证使用单独的测试数据库：

```powershell
pwsh -File scripts/start-local.ps1 -SkipBuild -TestDatabase -Port 8081
node scripts/verify-backend.cjs
$env:UI_BASE_URL='http://127.0.0.1:8081'
node prototype/verify-cloud-ui.cjs
```

API 检查默认 8081，`TEST_API_BASE_URL` 可覆盖；云 UI 默认 8080，需显式指定测试端口。测试生成随机合成账户，不清库；API 留一份档案供重启验证，凭据仅在 ignored `.local/backend-restart-check.json`。正常停止其他 Java 实例后，再停止 8081 与 MySQL、重启测试实例，运行 `node scripts/verify-backend.cjs --restart-check`。不要在真人数据库中批量创建测试账户或删除其他数据。完整命令见[后端文档](docs/BACKEND.md)。

数据库快照使用 LONGTEXT + JSON_VALID，必须精确保留上传数值；测试不能用增加浮点容差掩盖存储重编码。新迁移新增 Flyway 文件，不改已应用版本；存储校验也不能被描述为独立验证训练结果。

## 必须保持的实验约定

1. 训练梯度只使用训练集。验证集供开发选择；测试集仅通过最终评价入口读取，之后冻结当前实验。
2. 反传视图区分单样本梯度与训练集平均梯度，图形和曲线使用真实计算结果。
3. 对照实验一次仅改变一个条件。保持数据、划分、初始参数与未比较配置一致，同步训练步数；比较损失时使用共同指标。
4. 新增数据或模型时说明数据生成/来源、输出与损失匹配、划分策略、随机性和结论边界。更改计算需要能发现真实错误的核验，例如解析参考、有限差分或隔离行为检查。
5. CFD 扩展写清方程、单位、物性、边界、离散求解、工况划分和数值核验。当前平行板示例的解析对照不替代新物理问题的验证，更不等于实验验证。
6. 修改引擎、数据、划分或导出结构时评估版本兼容。提供旧实验的恢复核验、明确拒绝行为或有依据的迁移；不能静默改变旧实验语义。
7. 保留 Vue 2 的当前约束；主技术栈、优化器与后端范围的变更应先说明迁移成本和兼容策略。

## 提交与 Pull Request

每个提交围绕一个可说明的问题，使用有意义的描述，例如 `fix: 导入冻结实验后仍禁止训练` 或 `docs: 补充离线启动步骤`。不伪造历史提交、测试记录或贡献者，不提交 `node_modules`、令牌和私人实验数据。

PR 描述应包含问题与修改后的行为、支持范围、实际执行的验证，以及相关截图或复现配置。数学或物理变更还要说明约定、参考与边界；只做视觉改动时，不声称改善模型效果或学习成效。

新增功能、缺陷修复和兼容变更同步写入 [CHANGELOG.md](CHANGELOG.md)，记录用户可见行为与必要限制。若修改了操作或环境要求，同时更新 README 和快速入门。提交前检查 `git diff`，确认没有无关文件、敏感信息和未经解释的大规模格式变化。

维护者每个实际完成的较大更新批次将代码与日志一起提交并推送到 Gitee，再读取远端分支核对提交。推送失败时保留本地提交并明确记录未同步状态，不使用强制推送。协作者通过自己的分支或 Fork 提交 PR；本项目的同步授权不授予外部贡献者直接推送权限。

贡献遵循项目 [MIT 许可证](LICENSE)，保留第三方版权声明。引用或纳入上游代码、素材、数据时，先核实许可并更新[第三方声明](prototype/THIRD_PARTY_NOTICES.md)。
