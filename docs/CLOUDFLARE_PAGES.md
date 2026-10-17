# Cloudflare Pages 公开体验版

本指南使用 **Pages Direct Upload（直接上传）** 发布 YUNeuro 的静态公开体验版。无需租服务器、启动本机 Java/MySQL 或先购买域名；发布成功后使用 Cloudflare 分配的 `pages.dev` 地址。本仓库提供打包工具，**尚未记录已发布的公网地址**。

## 功能范围

| 可以使用 | 此版本不提供 |
| --- | --- |
| 小型网络训练、神经元与权重检查、前向与反向传播 | 注册、登录和退出账户 |
| 案例库、单变量对照、简化 CFD 代理模型流程 | 云档案的保存、恢复和删除 |
| 浏览器本地保存、JSON 导入导出、字号设置 | 云端只读分享及从分享复制档案 |

训练在访客浏览器中执行。浏览器本地记录与所用域名、设备和浏览器有关；换电脑、换域名或清除浏览器数据后，记录不会自动迁移，需要提前导出 JSON。完整 Java/MySQL 模式继续保留在仓库中。

## 1. 生成上传文件

在仓库根目录使用 Node.js 24 执行：

```sh
npm run build:pages
```

也可直接运行 `node scripts/build-pages.cjs`。输出位置：

```text
.local/cloudflare-pages/
├── site/                 # 可以直接上传的站点文件目录
└── yuneuro-pages.zip     # 推荐通过控制台上传的压缩包
```

**只上传 `yuneuro-pages.zip` 或 `site` 目录。** 打开 ZIP 应直接看到 `index.html`，不能在外面再套一层 `site` 文件夹。不要上传整个仓库、整个 `.local` 目录、数据库、后端配置或本地凭据。

这个命令仅生成文件，不会登录 Cloudflare、创建项目或发布网站。

更新发布内容后，可先执行 `npm run test:pages`。这个检查会重新打包，在临时静态端口验证实际发布目录，检查资源、公开模式及 API 隔离，并运行既有训练/文件界面和字号回归；需要先 `npm ci` 并安装 Google Chrome。检查通过不代表已经部署到 Cloudflare。

## 2. 在已登录的 Cloudflare 控制台发布

1. 进入 [Cloudflare 控制台](https://dash.cloudflare.com/)，打开 **Workers & Pages**。
2. 点击 **Create application（创建应用）**，进入 **Pages** 的 **Get started（开始使用）**，选择 **Drag and drop your files / Upload assets（拖放文件 / 上传资源）**。界面文案可能因语言不同而变化；需要选择 **Pages** 的上传方式，如果当前显示创建 Worker，先切换至 Pages。
3. 项目名称填写 `yuneuro`。如果名称或地址被占用，可以加字母或数字后缀，例如 `yuneuro-lab-7296`。
4. 上传 `.local/cloudflare-pages/yuneuro-pages.zip`，等待文件检查完成。直接上传使用已经生成的文件，无需在控制台填写 npm 构建命令。
5. 点击 **Deploy site / Save and Deploy（部署站点 / 保存并部署）**。
6. 等待部署成功，从控制台复制实际分配的生产网址。`https://<项目名>.pages.dev` 是格式示例，不能据此认定某个地址已属于本项目。

控制台上传支持 ZIP 或单个资源目录；操作路径及平台网址规则见 [Cloudflare Direct Upload 官方说明](https://developers.cloudflare.com/pages/get-started/direct-upload/#drag-and-drop)。选择 Direct Upload 后，同一项目不能直接切换为 Git 集成；需要 Git 自动构建时应另建对应项目。

## 3. 发布后核对

- 在无痕窗口打开实际生产网址，确认显示 YUNeuro 和公开体验模式。
- 开始、暂停、单步运行一次训练，检查损失曲线、神经元数值和反向传播。
- 打开案例和对照实验，尝试 JSON 导出、导入和字号设置。
- 确认页面明确提示云端功能不可用，未出现可操作的登录或云档案入口。
- 用另一台设备或手机打开同一个网址，确认可用；再将实际网址补充到 README。

托管成功后，本机可以关机，访客仍可访问已上传的静态站点。不同网络的访问情况需要实测。公开体验版的上线不表示 Java/MySQL 后端已完成公网部署。

## 4. 后续更新

源码和更新日志继续维护在 [Gitee 主仓库](https://gitee.com/xiao-qi729696442/chySDXX)，提交到 Gitee 不会自动更新这个 Direct Upload 站点。

每次发布新的前端体验内容时，重新执行 `npm run build:pages`，进入原 Pages 项目，选择 **Create a new deployment（创建新部署）**，选择 **Production（生产环境）**，上传新的 ZIP 并部署。更新原项目可继续使用原生产地址；不要为每次代码更新都新建一个项目。

后续也可使用 [Wrangler 命令行部署](https://developers.cloudflare.com/pages/get-started/direct-upload/#wrangler-cli)：

```sh
npx wrangler login
npx wrangler pages deploy .local/cloudflare-pages/site --project-name=<实际项目名> --branch=<生产分支名>
```

Wrangler 上传目录，不上传 ZIP；生产分支名应与项目配置一致，例如 `master`。首次使用先核对项目名和生产分支，再执行部署。账户登录在本机浏览器完成，不将令牌、密码或账户配置写入仓库。

## 常见问题

- **首页 404：** 检查上传包根目录是否有 `index.html`，以及是否误把整个仓库或外层文件夹作为站点。
- **仍显示旧页面：** 确认创建的是生产部署，打开生产网址后强制刷新；预览部署地址与生产地址不同。
- **要求购买域名：** 返回 Pages 项目的部署页面，使用分配的 `pages.dev` 地址；自定义域名是后续可选配置。
- **云档案不能用：** 这是静态公开体验版的范围。需要完整云功能时，使用本地 Java/MySQL 模式或另行完成后端公网部署。
