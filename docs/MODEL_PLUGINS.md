# 多模型插件与可视化协议

本轮提供浏览器端的小型模型插件。Java/MySQL 继续负责既有档案与权限，不执行模型训练。这里说明实际接口及支持边界，不能把通过插件协议等同于模型计算已经正确。

本轮五个方案是：原 MLP 适配器、8×8 合成图像 CNN、六步数值序列 LSTM、单层双头因果 Transformer、固定一维平行板 PINN。公共 v1 会话当前以标量预测、小规模内置数据与固定任务为范围；多分类向量输出、任意外部数据、通用高阶自动微分或远程计算可能需要升级协议，不能承诺所有未来模型零改动。公共界面只按配置和观察数据渲染，不按模型名称维护训练分支。

## 目录与构建发现

```text
prototype/
  model-core.js             # 标量自动微分与通用监督学习会话
  model-registry.js         # 受控目录读取、按需加载
  model-catalog.js          # 自动生成，不手工维护模型名称列表
  models/
    <模型标识>/
      manifest.json         # 标识、配置、任务、能力、资源
      entry.js              # 创建独立实验会话
    _shared/                # 清单声明的共享运行资源
scripts/
  model-catalog.cjs         # 发现并校验清单，生成目录
```

浏览器不能扫描仓库文件夹。`node scripts/model-catalog.cjs` 在构建时发现 `prototype/models/` 下的模型目录；本地服务与静态构建使用生成的目录。模型文件夹名称必须与清单 `id` 一致，使用小写英文、数字及连字符；以 `_` 开头的目录不作为模型入口。

公开静态包仅收录清单指定的入口、依赖与资源，拒绝受控目录外的路径及链接。不要把整个仓库递归上传，也不要把凭据或本地实验放入插件目录。`dependencies` 中的脚本按顺序先于入口加载；`assets` 表示打包资源，文件被收录不代表它会自动执行或自动注入样式。

首版只接受仓库内经维护者审阅的插件，不提供访客上传任意 JavaScript 的执行功能。新增符合协议的插件后仍须重新生成目录、构建、验证和发布。

## 清单约定

以下为新增简单回归插件的清单示例，尚不是仓库中的第六个已交付模型：

```json
{
  "id": "linear-demo",
  "name": "线性回归示例",
  "version": "1.0.0",
  "protocolVersion": 1,
  "entry": "entry.js",
  "architecture": "线性模型",
  "strategy": "监督学习",
  "task": "regression",
  "description": "用小型线性回归核验插件流程。",
  "inputDescription": "一个有限数值",
  "datasetKey": "linear-demo-v1",
  "datasetLabel": "独立划分的合成线性数据",
  "defaultConfig": { "seed": 42, "learningRate": 0.03 },
  "configSchema": [
    { "key": "learningRate", "label": "学习率", "type": "number", "min": 0.001, "max": 0.1, "step": 0.001 },
    { "key": "seed", "label": "随机种子", "type": "number", "min": 1, "max": 999999, "step": 1 }
  ],
  "capabilities": { "train": true, "step": true, "checkpoint": true, "gradients": true, "view2d": true, "view3d": true }
}
```

清单驱动模型选择器及配置表单。首版配置字段采用 `number` 和 `select`；选择字段的选项为 `{value, label}`。插件仍须验证实际配置对象，不能只依赖表单范围。未知字段、不兼容的数据和非法输入应明确拒绝，不能静默改写。

`datasetKey` 标识评价数据系列，`dataKeyFields` 只列实际改变数据或划分的配置字段。LSTM 与 Transformer 使用同一个固定序列案例，因此二者共享测试接触提醒，初始化种子变化不清除提醒；PINN 核验坐标也不随初始化改变。每个实验另有 UUID；本地终评记录阻止同一实验导入旧文件解除冻结。浏览器记录可被用户清理或修改，不提供防篡改或独立结果认证。

训练策略与网络架构分别记录。PINN 为物理约束训练方案，本轮使用 MLP 骨干，不把它当作与 CNN 并列的独立计算架构。模型选择器统一称为“模型方案”。

## 插件导出和独立会话

入口脚本注册到 `window.YUNModelPlugins[id]`，提供 `create(config)`；插件可以同时导出 CommonJS 供 Node 数值校验使用。每次调用创建独立的权重和状态，不能把可变参数存成多个实验共用的单例。

通用监督模型可以使用 `YUNModelCore.SupervisedSession`：

```javascript
const session = new Core.SupervisedSession({
  id: 'linear-demo',
  version: '1.0.0',
  config,
  dataVersion: 'linear-demo-v1',
  parameters,                  // 扁平的 Core.Value 参数数组
  splits: {train, validation, test}, // 每项样本至少含 {x, y}
  learningRate: config.learningRate,
  batchSize: 4,
  gradientClip: 5,
  classification: false,
  predict: x => forward(x).data,
  loss: sample => forward(sample.x).sub(sample.y).pow(2),
  describe: () => ({name: '线性回归示例', loss: 'MSE'}),
  observe: sample => makeObservation(sample)
});
```

`predict` 返回有限数值；`loss` 返回标量 `Value`。可提供 `evaluate(sample) => {prediction, loss}`，在评价阶段共用一次前向计算。通用会话会在评价和观察时关闭参数梯度记录。

| 接口 | 本轮含义 |
| --- | --- |
| `describe()` | 配置、任务、参数量、数据划分和计算边界 |
| `trainStep()` | 一次参数更新，返回更新后的训练和验证指标 |
| `predict(x)` | 对合法输入预测，不更新参数 |
| `metrics()` / `metrics('validation')` | 训练或验证指标；冻结前拒绝 `metrics('test')` |
| `finalizeTest()` | 最终评估并冻结，重复查看使用缓存 |
| `observe(index, split)` | 默认观察训练样本，返回结构与张量 |
| `trainingContext()`（可选） | 只读返回真实下次／上次更新的数据范围、优化器及梯度对应参数时刻 |
| `lastUpdateTrace()`（可选） | 最近一次成功更新的只读内存记录；恢复与释放后为空，不进入检查点 |
| `checkpoint()` / `restore(state)` | 完整检查点与校验恢复 |
| `dispose()` | 禁止继续使用已释放会话，由调用者撤销引用 |

`step` 是当前更新步数属性，不是训练方法。不要用它替代 `trainStep()`。

通用监督会话使用固定顺序循环的小批次 SGD；批次只从训练集选取。梯度先取小批均值，再按声明的全局范数上限裁剪。现有 MLP 适配器仍使用原来的训练集全批均值更新，不因统一接口而改变其计算算法。PINN 使用专门会话，保留物理方程、边界与解析核验指标。

`trainingContext()` 返回 `{kind, optimizer, next, last}`：`next` 和非空的 `last` 包含零起始训练索引 `indices` 及数量 `count`；物理训练另列 `boundaryCount`，`last.parameterStep` 是梯度计算时的参数更新次数。`kind` 为 `batch`、`full` 或 `physics`。观察样本不决定真实批次，验证或测试样本不能出现在训练范围中。循环采样的上次范围可由检查点游标重建，但这不等于恢复了历史计算轨迹。

Core 的 `lastUpdateTrace()` 直接采集成功更新使用的 `batchLossBefore`、`sampleIndices`、`fromStep/toStep`、学习率、梯度范数／裁剪系数和各参数的 `{label,before,gradient,appliedGradient,after}`。界面播放五个解释阶段，只读取记录，不调用 `trainStep()`；观察样本的前向预测与真实批次平均损失分别标注。这里只保留最新一份记录，恢复存档不伪造过去的梯度轨迹。当前 CNN、LSTM、Transformer 接入该 SGD 回放；原 MLP、PINN 未实现这一可选记录接口。

## 自动微分工具

`new Core.Value(number, label)` 创建标量；参数值和梯度分别为 `.data`、`.grad`。支持 `add/sub/mul/div/pow/neg/tanh/sigmoid/relu/exp/log/sqrt/softplus`、`backward()`，以及 `Core.sum/mean/seededRandom/withNoGrad`。

反向传播按实际计算图执行。会话在每次小批次前清空参数梯度；不能用未清空的旧梯度更新。`softplus` 使用数值稳定形式，二元交叉熵可由 `logit.softplus().sub(logit.mul(label))` 计算。

这是教学规模的标量计算图，不是通用高性能张量框架，不支持自动的任意高阶求导。当前 PINN 显式构造 Tanh 网络对坐标的二阶导数，再对参数求梯度；不能据此宣称所有 PDE 或所有激活函数均已支持。

## 观察数据和二维、三维视图

观察接口建议返回以下结构，图和张量中的数值必须来自实际参数或前向计算：

```javascript
{
  graph: {
    nodes: [{id: 'hidden-0', label: '隐藏单元', layer: 1, value: 0.12}],
    edges: [{source: 'input-0', target: 'hidden-0', kind: 'parameter', weight: 0.31}],
    edgeValueLabel: '连接权重（当前参数）'
  },
  tensors: [{
    label: '特征图 1',
    shape: [6, 6],
    values: [],                 // 实际应有 36 个有限数值，按行展平
    axes: ['行', '列'],
    scope: '选定训练样本，激活后'
  }],
  sample: {input: [], target: 1, prediction: 0.71}
}
```

上例数值仅解释字段，不是性能或训练结果。二维和三维结构视图读取同一 `graph`，切换视角不改变权重、更新步数或数据。三维表示计算拓扑的空间布局，不是神经网络的物理真实形状；空间布局也不会把一维平行板案例变成三维 CFD 求解。

CNN 通道节点是聚合视图，应说明边权是否为均值，而不能把聚合连接冒充完整展开计算图。LSTM 时间步、Transformer 注意力、PINN 坐标和残差都有不同轴含义，不能只返回一组无说明的数值。

`graph.layerLabels` 按层编号声明实际阶段标题，`graph.axisNote` 说明横向维度；LSTM 的层编号表示共享参数单元的时间展开，不是堆叠深度。张量的 `axes` 必须对应形状轴；混合物理量可用 `valueLabels` 给每个元素命名，避免只显示通用行列。

模型专属解释是可选增强：`observe()` 可以返回 `explanation:{kind,...}`。解释器通过 `Vue.component(name, ...)` 注册，并登记到 `window.YUNModelViews[kind]=name`；公共工作台传入 `observation/sampleIndex/step/running/busy`，无需针对每个新模型修改工作台分支。没有登记视图时仍显示通用结构与张量。当前 `cnn-local` 包含真实输入、各通道卷积核／偏置／激活前值／激活值／池化值及读出记录；CNN 视图只解释该次前向数据，不持有训练器。新增脚本必须进入受控模型资源或静态资源白名单。

边的 `kind` 区分 `parameter`（参数）、`aggregate`（参数聚合量）、`attention`（当前样本的注意力系数）和 `structure`（固定运算关系）。结构边即使因兼容性保留 `weight:1`，也不按可学习权重渲染。注意力系数变化不能解释为因果证据。

公共 `model-graph.js` 将真实响应映射为连续颜色、节点半径和连线粗细；响应采用固定单调尺度。“本次更新变化”使用同一实验、同一样本的更新前后差值，并明确按本次最大绝对差缩放。换模型、换样本或新建实验时清除对照，避免混淆输入变化和训练变化。该差值对照只保留在当前会话，载入档案后先显示当前响应，下一次更新再重建；不伪造过去的计算轨迹。暂停和冻结后不播放虚构流动，视角及节点选择不修改参数。

样本选择范围来自 `describe().splitInfo.train`，不截断为前 24 项。选择样本先通过 `observe(index)` 读取，成功后再同步编号、结构和张量；无效索引保留原观察并显示错误。`resetSession` 只保留仍有效的视图位置，参数、更新次数、指标历史、冻结状态和差值基线按新实验重建；编号超出新范围时回到样本 #1 并提示。数据键由插件的 `datasetKey` 与 `dataKeyFields` 声明，数据键变化会提示“同一编号可能对应不同数据”，不能把保留编号描述成保留同一样本。各模型和 JSON 存档仍分别保存自己的视图。

通用会话的 `gradients` 是上一次训练小批次的裁剪前均值梯度；`gradientNorm`、`gradientScale` 给出裁剪信息。结构和特征图是在当前参数下重算的观察，不能把它们与更新前的梯度描述成同一个时间点。旧 MLP 的单样本局部梯度和全批更新梯度也须继续区分。

张量使用 `model-graph.js` 的 `buildTensor(tensor, beforeTensor, mode)` 生成逐格数值及颜色；不修改插件返回数据。只有同一样本更新前后的张量标签、形状和元素数一致且数据有限时才建立对照，否则显示当前值。当前值按固定单调尺度 `|v|/(1+|v|)` 着色；差值模式按该张量本次最大绝对差着色，零差值保持淡色。禁止用逐帧归一化、低精度文字或虚构动画代替真实更新证据。

工作台一次更新前同时采集结构和全部张量，更新后使用相同样本重新观察。张量选择、观察方式与格子位置只改变视图；`tensorMode`、`tensorCellIndex` 保存到视图，更新前基线不保存，恢复档案后须重新更新才能形成新对照。换样本、模型、新建实验与结构对照一起清除张量基线。高维张量以末轴分列展开，格子坐标不冒充完整的高维索引。

当前 CNN 在 Tanh 后执行 2×2、步长 2、无补零的平均池化，6×6 变为 3×3；各格应等于对应四个特征值的均值。完整无重叠分块保留全图均值，故通道聚合图中卷积节点与池化节点均值相等是预期性质，须以完整张量核验空间变化。这个结论不外推到最大池化、补零或不完整覆盖的窗口。

## 数据隔离、切换与存档

每个插件负责固定数据版本和合法输入尺寸。图像、序列及物理配点不能自动互相复用；首版新增模型使用各自内置的小案例，不支持任意 CSV 或任意图片上传。

配置、参数、SGD 游标、随机信息、绘图历史、冻结状态、测试缓存及测试暴露记录必须随检查点保存。恢复先完整校验，再整体替换；失败不破坏当前实验。正在训练时切换模型必须先暂停，旧异步任务不得写入新模型页面。存储失败应提示并保留当前状态。

同一实验冻结后不能通过恢复较早的未冻结检查点解除冻结。即使另建实验，也应保留已经接触该划分测试数据的提示；清空历史或更换实验名称不会重新获得独立测试证据。浏览器存档和指标属于用户端计算记录，不是服务端数值认证。

原 `jianwei-experiment` v2 和 `jianwei-comparison` v1 继续由旧功能导入恢复；不要将它们静默解释成新模型存档。新插件检查点带模型与版本信息，不放宽 Java 端原有 MLP 快照校验。**本轮新增模型的保存与导入导出以本地为边界，不能宣称 CNN、LSTM、Transformer、PINN 已具备云档案能力。**

## 新增模型的完成条件

新增一个目录与清单能够出现在选择器中，只证明发现机制可用。插件至少还须完成：

1. 输入、配置、参数维度和存档校验；不支持能力如实禁用。
2. 对代表参数作有限差分梯度检查，或对已知小问题作独立参考核验。
3. 真实参数更新、有限指标、训练与验证划分隔离；测试不参与开发曲线。
4. 保存后精确续训、冻结缓存恢复、坏存档拒绝和插件失败隔离。
5. 修改记录和范围说明；复杂模型需明确浏览器计算规模。

超出现有图、张量、配置或计算能力的插件可能需要升级协议及公共层。可扩展承诺是“符合协议时无需改旧模型算法”，不是“所有未来模型永远无需改代码”。
