'use strict';

// 只发现受控模型目录及清单声明的资源；不递归打包仓库或执行插件代码。
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const prototype = path.join(root, 'prototype');
const directory = path.join(prototype, 'models');
function discover(base = directory) {
  const catalog = [], assets = new Set(), ids = new Set();
  const include = relative => {
    const resolved = path.resolve(base, relative);
    if (!resolved.startsWith(path.resolve(base) + path.sep) || !/\.(js|json|css)$/.test(resolved)) throw new Error('插件资源超出受控目录：' + relative);
    if (!fs.existsSync(resolved) || fs.realpathSync(resolved) !== resolved || !fs.statSync(resolved).isFile()) throw new Error('插件资源无效或包含链接：' + relative);
    const name = 'models/' + path.relative(base, resolved).split(path.sep).join('/');
    assets.add(name); return name;
  };
  for (const item of fs.readdirSync(base, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name))) {
    if (!item.isDirectory() || item.name.startsWith('_')) continue;
    const filename = path.join(base, item.name, 'manifest.json');
    if (!fs.existsSync(filename)) continue;
    const m = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (!/^[a-z][a-z0-9-]*$/.test(m.id) || m.id !== item.name || ids.has(m.id) || !m.name || !m.defaultConfig || !Array.isArray(m.configSchema)) throw new Error('模型清单不合法：' + item.name);
    if (m.protocolVersion !== 1) throw new Error('不支持的模型协议：' + m.id);
    ids.add(m.id);
    include(item.name + '/manifest.json');
    const entry = include(item.name + '/' + (m.entry || 'entry.js'));
    const dependencies = (m.dependencies || []).map(name => include(item.name + '/' + name));
    for (const name of m.assets || []) include(item.name + '/' + name);
    catalog.push({ ...m, entry, dependencies });
  }
  // 默认模型只影响初始选择；新增模型不需要在此维护名称列表。
  catalog.sort((a,b) => (a.order || 100) - (b.order || 100) || a.id.localeCompare(b.id));
  return { catalog, assets: [...assets].sort() };
}
function generate() {
  const result = discover();
  fs.writeFileSync(path.join(prototype, 'model-catalog.js'), '/* 由 scripts/model-catalog.cjs 自动生成；请修改模型清单。 */\nwindow.YUNModelCatalog = ' + JSON.stringify(result.catalog, null, 2) + ';\n');
  return result;
}
module.exports = { discover, generate };
if (require.main === module) console.log('模型目录已生成：' + generate().catalog.length + ' 个插件。');
