# 第三方组件

Java、数据库驱动与本地工具的声明见[后端第三方说明](../backend/THIRD_PARTY_NOTICES.md)。根目录 MIT 不覆盖第三方组件各自的许可。

## Vue.js 2.7.16

- 用途：浏览器界面运行。
- 本地文件：`vendor/vue.min.js`。
- 来源：<https://cdn.jsdelivr.net/npm/vue@2.7.16/dist/vue.min.js>。
- 上游：<https://github.com/vuejs/vue/tree/v2.7.16>。
- 许可证：MIT，运行文件保留上游版权声明。

Copyright (c) 2013-present, Yuxi (Evan) You

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## 原型绘图与计算

网络图、图标、函数图、示例数据与 MLP 内核在本项目中实现。本轮未复制 Neural Lab、TensorFlow Playground 或其他可视化系统的应用源码。

## 开发验证依赖

- Playwright / playwright-core：1.62.1，来源 <https://github.com/microsoft/playwright>，Apache-2.0。仅通过 `package-lock.json` 固定版本，安装到被忽略的 `node_modules/`，不作为应用运行资源分发。上游许可随 npm 包提供。
- macOS 上可能安装的可选依赖 fsevents：2.3.2，MIT，上游 <https://github.com/fsevents/fsevents>。本轮 Windows 验证没有安装该平台依赖。
- Google Chrome 为用户自行安装的浏览器，不随仓库分发。
