# GitHub Pages 发布指南

YUNeuro 的公开体验版可发布到 GitHub Pages，训练在访客浏览器执行。Gitee 继续作为源码主仓库；GitHub 用于同步源码和发布静态站点。公开仓库可使用 GitHub Free 的 Pages 服务，见[官方说明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)。

## 发布目标与状态

公开仓库为 [chen729696442/YUNeuro](https://github.com/chen729696442/YUNeuro)，源码分支为 `master`，Pages 使用 GitHub Actions 与 HTTPS。2026-12-09 首次发布成功，实际地址为 [YUNeuro 在线体验](https://chen729696442.github.io/YUNeuro/)，可[直接进入多模型工作台](https://chen729696442.github.io/YUNeuro/#models)。首次成功部署的源码提交为 `b6dfab1`，构建与发布均通过，见[工作流记录](https://github.com/chen729696442/YUNeuro/actions/runs/48222587567)；后续版本以最新成功记录为准。

此版本提供浏览器训练、可视化、本地保存与 JSON 文件操作；Java、MySQL、账号及云档案需要另外部署。换域名或设备不会自动带走本地实验，应先在旧站导出 JSON，再在新站导入。

## 本地构建与检查

在仓库根目录使用 Node.js 24。构建无需安装依赖；界面检查需先运行 `npm ci` 并安装 Google Chrome：

```sh
npm run build:github-pages
npm run test:github-pages
```

对应底层命令：

```sh
node scripts/build-pages.cjs --target=github --base-path=/YUNeuro/
node scripts/verify-pages.cjs --target=github --base-path=/YUNeuro/
```

产物为 `.local/github-pages/site/` 和 `.local/github-pages/yuneuro-github-pages.zip`。构建只收录白名单资源并关闭云接口；上传目录中包含 `.nojekyll`，不包含 Cloudflare 专用 `_headers`。404 页返回 `/YUNeuro/`，脚本、样式和模型使用项目子路径。不要上传整个仓库或整个 `.local/`；其中可能包含数据库和本机凭据。

## 首次启用 Pages

1. 在指定账号下创建公开的 `YUNeuro` 仓库，同步源码，保留已有 Gitee 历史和 `origin`。
2. 在 GitHub 仓库的 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**，对应 API 设置为 `build_type: workflow`。
3. 将 `.github/workflows/pages.yml` 随 `master` 推送，或从 **Actions** 手动运行工作流。
4. 等待构建和发布均成功，打开工作流给出的实际网址，核对首页、CNN 联动、单次更新、冻结、JSON 和手机布局。

工作流只允许 `chen729696442/YUNeuro` 的非 fork 仓库及 `master` 发布。构建先运行多模型数值／会话检查，再生成受控静态包；发布阶段使用 Pages 和身份令牌权限，只上传 `site/`。它不需要手工保存访问令牌为仓库 Secret。机制见[GitHub Pages 官方工作流说明](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。

## 后续同步与回滚

完成变更、相关验证和更新日志后，将同一提交推送到两个远端：

```sh
git push origin master
git push github master
```

其中 `origin` 为 Gitee，`github` 指向 `https://github.com/chen729696442/YUNeuro.git`。只推送 Gitee 不会触发 GitHub 部署。每次在 Actions 成功运行记录中核对触发提交，再对照 **Deployments → github-pages** 的部署记录；推送成功不等于网页已更新。

需要回滚时，用 `git revert` 生成撤销提交，验证后推送两个远端，等待重新发布；不强制推送或改写既有历史。

## 网络验收

2026-12-09 的本机对照中，旧 Cloudflare 地址经代理返回 200、直连超时。本项目 GitHub 正式网址已用全新、无登录且显式关闭代理的 Chrome 验收：首页 200，多模型界面 16/16、计算解释 17/17，零自动 API 请求与零页面运行错误；39 个公开文件与已验证产物内容一致，其中两个文件仅有 Windows／Linux 换行差异。390px 手机布局与嵌套 404 返回也通过。检查来自本机当前网络，仍须在另一台设备、Wi-Fi 和手机流量上分别实际验收。
