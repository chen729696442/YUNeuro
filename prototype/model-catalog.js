/* 由 scripts/model-catalog.cjs 自动生成；请修改模型清单。 */
window.YUNModelCatalog = [
  {
    "id": "mlp",
    "protocolVersion": 1,
    "version": "1.0.0",
    "order": 1,
    "name": "MLP",
    "description": "小型全连接网络；通过适配器保留原有计算引擎。",
    "architecture": "多层感知机",
    "strategy": "监督学习",
    "task": "二维分类与回归",
    "inputDescription": "两个数值输入、一个分类概率或回归输出；内置数据与划分。",
    "datasetLabel": "二维分类／回归",
    "datasetKey": "legacy-mlp",
    "dataKeyFields": [
      "dataset",
      "seed"
    ],
    "capabilities": {
      "training": true,
      "graph": true,
      "gradients": true,
      "checkpoint": true
    },
    "defaultConfig": {
      "dataset": "circle",
      "width": 4,
      "activation": "tanh",
      "learningRate": 0.08,
      "seed": 42
    },
    "configSchema": [
      {
        "key": "dataset",
        "label": "案例与数据",
        "type": "select",
        "options": [
          {
            "value": "circle",
            "label": "圆环分类"
          },
          {
            "value": "xor",
            "label": "异或分类"
          },
          {
            "value": "spiral",
            "label": "螺旋分类"
          },
          {
            "value": "regression",
            "label": "正弦回归"
          }
        ]
      },
      {
        "key": "width",
        "label": "两层隐藏层宽度",
        "type": "select",
        "options": [
          {
            "value": 4,
            "label": "4 / 3"
          },
          {
            "value": 8,
            "label": "8 / 7"
          }
        ]
      },
      {
        "key": "activation",
        "label": "激活函数",
        "type": "select",
        "options": [
          {
            "value": "tanh",
            "label": "Tanh"
          },
          {
            "value": "relu",
            "label": "ReLU"
          },
          {
            "value": "sigmoid",
            "label": "Sigmoid"
          }
        ]
      },
      {
        "key": "learningRate",
        "label": "学习率",
        "type": "select",
        "options": [
          {
            "value": 0.01,
            "label": "0.01"
          },
          {
            "value": 0.03,
            "label": "0.03"
          },
          {
            "value": 0.08,
            "label": "0.08"
          }
        ]
      },
      {
        "key": "seed",
        "label": "随机种子",
        "type": "select",
        "options": [
          {
            "value": 42,
            "label": "42"
          },
          {
            "value": 7,
            "label": "7"
          }
        ]
      }
    ],
    "entry": "models/mlp/entry.js",
    "dependencies": []
  },
  {
    "id": "cnn",
    "name": "小型 CNN",
    "version": "1.0.0",
    "protocolVersion": 1,
    "entry": "models/cnn/entry.js",
    "architecture": "CNN",
    "strategy": "监督学习",
    "description": "8×8 合成横线与竖线分类：卷积、Tanh、平均池化和分类输出。",
    "task": "classification",
    "dataset": "synthetic-lines-v1",
    "input": "8×8 单通道图像，像素范围 0–1",
    "inputDescription": "8×8 单通道图像，像素范围 0–1",
    "datasetKey": "synthetic-lines-v1",
    "dataKeyFields": [
      "seed"
    ],
    "datasetLabel": "合成横线与竖线图像",
    "defaultConfig": {
      "seed": 42,
      "learningRate": 0.08,
      "channels": 2
    },
    "configSchema": [
      {
        "key": "channels",
        "label": "卷积通道",
        "type": "select",
        "options": [
          {
            "value": 2,
            "label": "2 个"
          },
          {
            "value": 4,
            "label": "4 个"
          }
        ]
      },
      {
        "key": "learningRate",
        "label": "学习率",
        "type": "number",
        "min": 0.001,
        "max": 0.3,
        "step": 0.001
      },
      {
        "key": "seed",
        "label": "随机种子",
        "type": "number",
        "min": 1,
        "max": 999999,
        "step": 1
      }
    ],
    "capabilities": {
      "train": true,
      "step": true,
      "checkpoint": true,
      "gradients": true,
      "features": true,
      "view2d": true,
      "view3d": true
    },
    "observations": [
      "卷积核",
      "特征图",
      "池化结果",
      "参数梯度"
    ],
    "limits": "仅内置小图像案例，不支持任意图像尺寸或大规模图像训练。",
    "dependencies": []
  },
  {
    "id": "lstm",
    "version": "1.0.0",
    "protocolVersion": 1,
    "name": "小型 LSTM",
    "description": "六步数值序列预测下一值，观察真实门控、隐藏状态和细胞状态。",
    "inputDescription": "6 个按时间排列的有限数值；每步 1 个特征。",
    "task": "序列回归",
    "datasetKey": "sine-sequence-v1",
    "dataKeyFields": [],
    "datasetLabel": "独立正弦序列（按完整序列划分）",
    "architecture": "单层 LSTM + 线性读出",
    "strategy": "监督学习 / 小批次 SGD",
    "runtime": "browser-cpu",
    "entry": "models/lstm/entry.js",
    "dependencies": [
      "models/_shared/sequence-data.js"
    ],
    "defaultConfig": {
      "hiddenSize": 4,
      "learningRate": 0.03,
      "seed": 42
    },
    "configSchema": [
      {
        "key": "hiddenSize",
        "label": "隐藏状态维度",
        "type": "select",
        "default": 4,
        "options": [
          {
            "value": 4,
            "label": "4"
          },
          {
            "value": 6,
            "label": "6"
          }
        ]
      },
      {
        "key": "learningRate",
        "label": "学习率",
        "type": "select",
        "default": 0.03,
        "options": [
          {
            "value": 0.001,
            "label": "0.001"
          },
          {
            "value": 0.01,
            "label": "0.01"
          },
          {
            "value": 0.03,
            "label": "0.03"
          },
          {
            "value": 0.08,
            "label": "0.08"
          }
        ]
      },
      {
        "key": "seed",
        "label": "初始化种子",
        "type": "select",
        "default": 42,
        "options": [
          {
            "value": 42,
            "label": "42"
          },
          {
            "value": 7,
            "label": "7"
          },
          {
            "value": 2026,
            "label": "2026"
          }
        ]
      }
    ],
    "capabilities": {
      "training": true,
      "singleStep": true,
      "checkpoint": true,
      "gradients": true,
      "tensors": true,
      "view2d": true,
      "view3d": true,
      "cloudArchive": false
    }
  },
  {
    "id": "pinn",
    "name": "PINN · 平行板流动",
    "version": "1.0.0",
    "protocolVersion": 1,
    "entry": "models/pinn/entry.js",
    "description": "以单隐藏层 Tanh MLP 最小化方程残差和壁面边界误差，求解固定物理条件下的一维稳态平行板速度剖面。",
    "architecture": "MLP",
    "strategy": "物理约束训练",
    "task": "一维稳态边值问题",
    "inputDescription": "一个无量纲坐标 z∈[-1,1]；固定方程 u''+2=0，壁面 u(-1)=u(1)=0。",
    "datasetLabel": "平行板方程与边界（无量纲）",
    "datasetKey": "channel-pinn-v1",
    "defaultConfig": {
      "hidden": 8,
      "activation": "tanh",
      "learningRate": 0.01,
      "boundaryWeight": 2,
      "seed": 42,
      "dataset": "channel-pinn"
    },
    "configSchema": [
      {
        "key": "hidden",
        "label": "隐藏神经元数",
        "type": "select",
        "options": [
          {
            "value": 4,
            "label": "4"
          },
          {
            "value": 8,
            "label": "8"
          },
          {
            "value": 12,
            "label": "12"
          }
        ]
      },
      {
        "key": "learningRate",
        "label": "学习率",
        "type": "select",
        "options": [
          {
            "value": 0.003,
            "label": "0.003"
          },
          {
            "value": 0.01,
            "label": "0.01"
          },
          {
            "value": 0.02,
            "label": "0.02"
          }
        ]
      },
      {
        "key": "boundaryWeight",
        "label": "边界损失权重",
        "type": "select",
        "options": [
          {
            "value": 1,
            "label": "1"
          },
          {
            "value": 2,
            "label": "2"
          },
          {
            "value": 5,
            "label": "5"
          }
        ]
      },
      {
        "key": "seed",
        "label": "初始化种子",
        "type": "select",
        "options": [
          {
            "value": 7,
            "label": "7"
          },
          {
            "value": 42,
            "label": "42"
          },
          {
            "value": 123,
            "label": "123"
          }
        ]
      }
    ],
    "capabilities": {
      "training": true,
      "singleStep": true,
      "checkpoint": true,
      "gradients": true,
      "view2d": true,
      "view3d": true,
      "tensors": true,
      "cloudArchive": false,
      "physicsResidual": true,
      "profile": true
    },
    "limits": "固定几何、物性和充分发展稳态层流；无多维流场或一般 PDE 求解能力。边界是所有阶段共用的已知约束，内部核验坐标独立划分。",
    "dependencies": []
  },
  {
    "id": "transformer",
    "version": "1.0.0",
    "protocolVersion": 1,
    "name": "小型 Transformer",
    "description": "单层、双头、因果自注意力的短序列预测；包含位置编码、残差、层归一化及前馈层。",
    "inputDescription": "6 个按时间排列的有限数值；每步 1 个特征。",
    "task": "序列回归",
    "datasetKey": "sine-sequence-v1",
    "dataKeyFields": [],
    "datasetLabel": "独立正弦序列（按完整序列划分）",
    "architecture": "单层双头因果 Transformer + 线性读出",
    "strategy": "监督学习 / 小批次 SGD",
    "runtime": "browser-cpu",
    "entry": "models/transformer/entry.js",
    "dependencies": [
      "models/_shared/sequence-data.js"
    ],
    "defaultConfig": {
      "modelWidth": 4,
      "learningRate": 0.01,
      "seed": 42
    },
    "configSchema": [
      {
        "key": "modelWidth",
        "label": "模型宽度（双头）",
        "type": "select",
        "default": 4,
        "options": [
          {
            "value": 4,
            "label": "4（每头 2 维）"
          },
          {
            "value": 6,
            "label": "6（每头 3 维）"
          }
        ]
      },
      {
        "key": "learningRate",
        "label": "学习率",
        "type": "select",
        "default": 0.01,
        "options": [
          {
            "value": 0.001,
            "label": "0.001"
          },
          {
            "value": 0.01,
            "label": "0.01"
          },
          {
            "value": 0.03,
            "label": "0.03"
          }
        ]
      },
      {
        "key": "seed",
        "label": "初始化种子",
        "type": "select",
        "default": 42,
        "options": [
          {
            "value": 42,
            "label": "42"
          },
          {
            "value": 7,
            "label": "7"
          },
          {
            "value": 2026,
            "label": "2026"
          }
        ]
      }
    ],
    "capabilities": {
      "training": true,
      "singleStep": true,
      "checkpoint": true,
      "gradients": true,
      "tensors": true,
      "attention": true,
      "view2d": true,
      "view3d": true,
      "cloudArchive": false
    }
  }
];
