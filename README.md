# YUNeuro · 神经网络实验室



**[在线体验 YUNeuro](https://chen729696442.github.io/YUNeuro/)** · [直接进入多模型工作台](https://chen729696442.github.io/YUNeuro/#models) · 无需登录，支持浏览器训练与本地保存。

## 描述

一个面向公众自主学习的开源神经网络可视化实验室，通过交互式的小型网络训练，展示网络结构、前向计算、反向传播及参数变化。

## 目标用户

- **深度学习初学者**：具备基础数学知识、刚开始学习深度学习的本科生，通过实际数值理解神经元、激活函数、损失函数和梯度更新。
- **自主学习者**：希望通过案例和对照实验，观察网络配置与训练结果之间关系的公众用户。
- **开源贡献者**：希望扩展可视化模块、学习案例或实验存档功能的开发者。

## 当前状态

**当前版本：v0.3.1，已发布，可在本地运行，持续迭代中。** 已实现小型 MLP 分类与回归训练、前向与反向传播数值检查、7 个学习案例、单变量对照实验、简化 CFD 代理模型流程，以及本地保存、个人云档案和可撤销的只读分享。具体操作见下方“当前可以做什么”。

**仓库开发版新增多模型工作台（尚未发布新 Release）：** 同一界面真实训练 MLP、小型 CNN、LSTM、Transformer 和平行板 PINN，支持二维／可旋转三维结构、真实张量观察、检查点切换恢复及冻结终评。运行 `npm start` 后访问 **[多模型工作台](http://127.0.0.1:5173/#models)**。新工作台使用独立 IndexedDB 和 JSON 存档，暂不接入旧版云档案；小模型及三维布局不代表任意模型或三维流场求解能力。[插件开发说明](docs/MODEL_PLUGINS.md)。

计算图提供“当前响应强度”和“本次更新变化”：前者按真实节点值、连线数值连续显示颜色与大小，后者对照同一训练样本更新前后的差值。点击“单次更新”或开始训练即可观察；切换样本清除旧对照。训练通常改变参数和响应，网络拓扑保持固定。动态图专项检查使用 `npm run test:models:graph`。

在“真实计算观察”中可选择全部训练样本，或使用“上一个样本／下一个样本”切换；编号、输入张量和节点响应同步更新，不改变模型参数。同一模型应用新配置时保留有效的观察样本编号，超出新训练集范围才返回样本 #1；数据配置改变后，同一编号可能对应不同数据。样本选择随检查点和 JSON 视图保存恢复。回归检查使用 `npm run test:models:samples`。

张量热力图独立提供“当前数值／本次更新变化”。小矩阵显示四位小数，极小非零值使用科学计数；点击格子或用方向键可同时查看更多有效位的当前值、上次更新前数值和真实差值。当前值采用固定单调色阶，差值按本张量本次最大绝对变化缩放；换样本、模型或新建实验会清除旧对照。CNN 池化结果从 6×6 特征图经 2×2、步长 2 的平均池化得到 3×3；图中通道节点显示均值，完整无重叠的平均池化保留整体均值，并不表示逐格结果没有变化。专项检查使用 `npm run test:models:tensors`。

**计算过程联动：** 选择“小型 CNN”后，页面优先显示输入、共享卷积核、Tanh 后特征图及池化结果。点击特征格子可追溯输入 3×3 区域、九项乘积、偏置及真实激活；点击池化格子会高亮对应四个特征值并代入平均公式。分类结果同时显示横线／竖线概率、目标类别和预测是否正确。样本选择与训练操作位于顶部；训练范围分别说明下次／上次使用的真实数据，观察样本不会指定训练批次。

CNN、LSTM、Transformer 的 SGD 会话提供最近一次真实更新回放：点击“单次更新”，再在“一次真实更新回放”中查看批次平均损失、原始梯度、裁剪系数及参数更新公式。播放、拖动和参数选择只改变解释阶段；连续训练时先暂停再查看。记录仅驻留内存，切换样本／模型、重新配置或恢复档案后清空；MLP 与 PINN 本轮未接入该回放。结构与张量图明确标注实际显示模式，LSTM 横轴标为共享参数的时间展开。专项检查使用 `npm run test:models:explanation`。

**技术栈：Vue 2 + 浏览器 JavaScript 计算，Java 21 / Spring Boot 4.1.1 + MySQL 保存个人实验档案。** 浏览案例、训练和本地实验无需登录；登录后可保存、恢复工作台与对照实验，并创建只读分享。服务器负责保存与权限控制，不执行网络训练。

更名保留 `jianwei-experiment` / `jianwei-comparison` JSON 格式、浏览器存储键、数据库名及内部标识，兼容现有实验、字号设置和云档案；本次更名无需迁移数据。

**静态公开体验版已上线至 [GitHub Pages](https://chen729696442.github.io/YUNeuro/)**，包含上述开发版多模型、CNN 联动及更新回放，保留浏览器训练、本地保存和 JSON，关闭账户、云档案和分享。2026-12-09 在本机无代理的全新 Chrome 中，正式网址通过多模型 16/16、计算解释 17/17；39 个公开文件与已验证产物内容一致（计入 Windows／Linux 换行差异），首页 200、零自动 API 请求、手机布局和自定义 404 通过。其他设备及运营商仍需实际验收。`npm run build:github-pages` 生成发布目录；[GitHub 发布指南](docs/GITHUB_PAGES.md)说明自动发布与双远端同步。原 [Cloudflare 地址](https://yuneuro.729696442.workers.dev/)保留，当前网络直连超时、经代理可访问，历史部署见[Cloudflare 指南](docs/CLOUDFLARE_PAGES.md)。

已发布的 v0.3.1 中 CNN、RNN、Transformer 仅提供结构说明；上述开发版的真实训练位于新增“多模型工作台”。GitHub `master` 推送触发 Pages 自动构建和发布；只推送 Gitee 不会更新网站，Cloudflare 仍需单独上传。完整 Java/MySQL 公网部署尚未完成。CFD 与 PINN 案例均限固定条件下的平行板稳态层流，不代表复杂流场求解能力。后续功能规划见[路线图](docs/ROADMAP.md)。

发行说明：[0.2.0 前端实验室](docs/releases/0.2.0.md) · [0.3.0 后端档案与分享](docs/releases/0.3.0.md) · [0.3.1 中文注释维护版](docs/releases/0.3.1.md)。三个版本均已发布至 [Gitee Releases](https://gitee.com/xiao-qi729696442/chySDXX/releases)，维护版包含旧库的显式升级要求。

[快速入门](docs/GETTING_STARTED.md) · [Cloudflare 发布](docs/CLOUDFLARE_PAGES.md) · [后端与数据库](docs/BACKEND.md) · [架构与计算约定](docs/ARCHITECTURE.md) · [答辩说明：多模型接口与 Java 职责](docs/DEFENSE.md) · [贡献指南](CONTRIBUTING.md) · [更新日志](CHANGELOG.md) · [审阅清单](docs/REVIEW_CHECKLIST.md) · [项目范围演变](docs/PROJECT_HISTORY.md) · [Gitee 平台状态](docs/GITEE_SETTINGS.md)

## 启动完整系统

从 [Gitee](https://gitee.com/xiao-qi729696442/chySDXX)下载 ZIP，或克隆后进入仓库根目录：

```sh
git clone https://gitee.com/xiao-qi729696442/chySDXX.git
cd chySDXX
```

Windows x64 使用 PowerShell 7：

```powershell
pwsh -File scripts/setup-local.ps1
pwsh -File scripts/start-local.ps1
```

首次设置将 JDK 21、Maven 和 MySQL 安装到仓库内被 Git 忽略的 `.local/`，初始化本机 **3307** 端口的 MySQL 及 `jianwei`、`jianwei_test` 两个独立数据库，不安装 Windows 服务或修改全局 PATH。首次下载和 Maven 构建需要网络。访问 **[http://127.0.0.1:8080/](http://127.0.0.1:8080/)**，该服务同时提供页面和 API。

```powershell
pwsh -File scripts/stop-local.ps1
# 同时正常关闭本项目的 MySQL：
pwsh -File scripts/stop-local.ps1 -StopMysql
```

停止进程不清空档案。`.local/` 包含数据库及随机凭据，应保留并避免公开。已有构建可用 `start-local.ps1 -SkipBuild`；代码变更后先停止旧 Java 再重新构建。手工配置、API、环境变量与限制见[后端文档](docs/BACKEND.md)。Windows 完整启动及干净源码首次安装已验证，详见[本次发布记录](docs/releases/0.3.0.md)。

只体验浏览器计算时，用 Node.js 24 启动：

```sh
node prototype/server.mjs
```

访问 [http://127.0.0.1:5173/](http://127.0.0.1:5173/)。无需 Java、数据库或 npm 安装，Vue 2.7.16 已在仓库中；`/api` 固定代理到本机 8080 后端。未启动后端时，云端功能明确报错，浏览器训练、本地保存与 JSON 文件继续可用。两种模式见[快速入门](docs/GETTING_STARTED.md)。

## 界面预览

以下为可视化实验界面示例。数值对应截图中的配置与步数，不是对其他实验的效果承诺；云档案操作见快速入门。

![多模型工作台开发版](prototype/preview/yuneuro-multimodel.png)

![CNN 输入、卷积与池化的真实计算联动](prototype/preview/yuneuro-cnn-linked.png)

![实验工作台](prototype/preview/yuneuro-workbench.png)

![单变量对照实验](prototype/preview/yuneuro-compare.png)

![CFD 数据与代理建模流程](prototype/preview/yuneuro-cfd.png)

## 当前可以做什么

| 模块 | 已实现的操作与范围 |
| --- | --- |
| 多模型工作台（开发版） | MLP、8×8 合成图像 CNN、六步序列 LSTM／小型双头 Transformer、一维平行板 PINN；二维／三维结构、真实观察、本地检查点和冻结终评 |
| 实验工作台 | 环形、异或、螺旋二分类，正弦回归、离群点回归、CFD 速度代理；小型 MLP 的开始、暂停、单步与重置 |
| 神经元检查 | 选择节点与训练样本，查看加权输入、偏置、激活值及输出 |
| 训练与评价 | 分别观察训练、验证指标；确定配置后冻结模型，再计算一次测试指标 |
| 案例库 | 7 个包含问题、操作路径、观察指标和适用边界的案例 |
| 对照实验 | 同步比较激活函数、学习率或回归损失；依据共同验证指标选择一侧，终评后锁定两侧 |
| 函数与反向传播 | 激活函数及导数、MSE/MAE；单样本局部梯度与训练集平均梯度的更新预览 |
| 网络图谱 | MLP 可训练；CNN、RNN、Transformer 提供结构说明 |
| 本地实验 | 浏览器保留最近 5 个工作台实验；兼容 JSON 的导入、导出与冻结状态恢复 |
| 个人云档案 | 注册、登录、退出；工作台及对照的配置、权重、步数、指标曲线与冻结状态保存和恢复 |
| 只读分享 | 匿名查看摘要，登录后复制为个人档案；所有者可撤销链接，删除原档案也会撤销分享 |
| 字号设置 | 90%–150%、预设、恢复默认与浏览器记忆，不重置实验 |

**云档案按保存时的快照新建，不覆盖旧档案。** 后续训练不修改旧档案或分享内容；需要保存新状态时另存档案。撤销分享无法收回对方已经下载的副本。

初次进入会在本机真实运行 600 步，载入可继续探索的示例；重置回到第 0 步。每一步对训练集平均梯度执行一次全批次 SGD 更新，单次实验上限为 10,000 步。

## 建议的首次探索路径

1. 从案例库打开异或案例，运行并观察验证指标。
2. 选择神经元后进入反向传播，区分单样本导数与平均梯度更新。
3. 进行单变量对照；不同损失使用共同验证 MAE/RMSE 比较。
4. 依据验证结果确定配置，再冻结并评价测试集。
5. 导出 JSON 或本地保存；需要跨浏览器恢复与分享时，登录云端实验并另存档案。

CFD 入口串联“物理问题 → 数值求解 → 按工况划分 → 训练 → 验证 → 最终评价”，不需要外部 CFD 软件。

## 数据、结果与部署边界

- **数据隔离**：合成数据 160 点，训练/验证/测试为 96/32/32，分类按标签分层；验证与测试不参与梯度更新。
- **模型选择**：训练中不计算测试指标；终评缓存结果并冻结当前实验。新建实验不消除已知测试信息，页面保留重复暴露提醒。单次固定种子对照不能证明配置普遍更优。
- **CFD 范围**：固定几何与物性的平行板充分发展稳态层流，求解 `μu''(y) = −G`。12 个工况各 21 节点，按完整工况分为 8/2/2 组，即 168/42/42 样本。解析对照与残差属于该方程的数值核验，未经过实验测量验证，不支持复杂流动或范围外预测结论。
- **存档含义**：保存当前确定性 SGD 状态与指标历史，不保存所有步的完整计算轨迹。`source: browser-reported` 表示浏览器上传结果；服务器检查格式、范围及权限，**不代表独立重算或真实性认证**。
- **公开运行**：静态体验版已提供 HTTPS 访问；完整 Java/MySQL 后端尚未公网部署，密码重置/邮箱恢复、频率限制、多实例会话或数据库自动备份仍未实现，不声称完整服务已生产就绪。
- **计算限制**：开发版五模型限于上述小型内置任务，尚不支持任意外部数据、大型模型/GPU 训练或通用 CFD 求解。当前没有证明学生学习效果改善的研究证据。

## 验证

数值与对照状态核验无需第三方依赖：

```sh
node scripts/check.cjs
node prototype/verify-comparison-state.cjs
```

浏览器检查需 `npm ci`、本机 Google Chrome 和已启动的页面服务：

多模型数值与插件契约使用 `npm run test:models`；多模型浏览器交互使用 `npm run test:models:ui`。新增插件后执行 `npm run build:models`，`npm start` 和 `npm run build:pages` 也会重新生成目录。Java 打包前同样先生成目录。

```sh
node scripts/check.cjs --ui
```

真实 HTTP/MySQL 检查应使用隔离数据库：

```powershell
pwsh -File scripts/start-local.ps1 -TestDatabase -Port 8081
node scripts/verify-backend.cjs
```

脚本创建随机测试账号，不清空已有数据，保留一份档案供重启复查。0.3.0 的完整回归及首次安装结果见[发布记录](docs/releases/0.3.0.md)，后续中文注释批次与本次发布整理的实际验证分别见[0.3.1 记录](docs/releases/0.3.1.md)；未重跑的检查明确列出。逐项要求见[贡献指南](CONTRIBUTING.md)。检查不证明任意模型、物理问题或部署环境都有效。

## 代码结构与参与

```text
prototype/       Vue 2、浏览器训练/CFD/对照、本地与云档案交互、核验
backend/         Java API、会话权限、快照校验、MySQL 迁移
scripts/         本机设置/启动/停止与项目核验
docs/            使用、架构、数据库、评审与发布说明
```

缺陷报告附复现步骤、配置、种子、版本及实际/预期行为；实验 JSON 先去除私人信息。每次完成的大规模更新同步[更新日志](CHANGELOG.md)、验证、提交并推送至 Gitee，再核对远端。架构见[计算约定](docs/ARCHITECTURE.md)，维护事项见[后续清单](DEVELOPMENT_NOTES.md)。

源码说明注释使用中文，保留第三方版权与许可原文。下一步功能的优先级和验收条件见[功能建议](docs/ROADMAP.md)，其中新增项尚未实现。已安装旧版后端的用户，更新本次中文迁移注释前请阅读[旧库升级说明](docs/BACKEND.md#2026-10-17-中文注释维护的旧库升级)。

项目采用 [MIT License](LICENSE)，保留[第三方声明](prototype/THIRD_PARTY_NOTICES.md)。
