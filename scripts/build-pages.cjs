'use strict';

// 公开体验包只收录显式列出的运行资源；禁止递归复制仓库或本机配置。
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const root = fs.realpathSync(path.join(__dirname, '..'));
const args = process.argv.slice(2);
if (args.some(arg => !/^--(?:target|base-path)=/.test(arg)) || new Set(args.map(arg => arg.split('=')[0])).size !== args.length) throw new Error('参数只接受一次 --target=cloudflare|github 和 --base-path=/仓库名/。');
const target = args.find(arg => arg.startsWith('--target='))?.slice('--target='.length) || 'cloudflare';
const basePath = args.find(arg => arg.startsWith('--base-path='))?.slice('--base-path='.length) || '/';
if (!['cloudflare', 'github'].includes(target)) throw new Error('发布目标须为 cloudflare 或 github。');
if (!/^\/(?:[A-Za-z0-9._~-]+\/)*$/.test(basePath) || basePath.split('/').some(part => part === '.' || part === '..')) throw new Error('站点路径须以 / 开头和结尾，且不能包含相对目录或特殊字符。');
const discoveredModels = require('./model-catalog.cjs').generate();
const output = path.join(root, '.local', target + '-pages');
const site = path.join(output, 'site');
const archive = path.join(output, target === 'github' ? 'yuneuro-github-pages.zip' : 'yuneuro-pages.zip');
const assets = [
  'index.html', 'favicon.svg', 'styles.css', 'protocol.css', 'learning-views.css',
  'typography.css', 'cloud-ui.css', 'cfd.js', 'engine.js', 'experiments.js',
  'learning-views.js', 'cloud-client.js', 'cloud-views.js', 'app.js',
  'deployment-config.js', 'vendor/vue.min.js', 'THIRD_PARTY_NOTICES.md',
  'model-core.js', 'model-catalog.js', 'model-registry.js', 'model-graph.js', 'model-workbench.js', 'model-workbench.css',
  'cnn-explorer.js', 'cnn-explorer.css', 'update-replay.js',
  ...discoveredModels.assets,
];

// 生成标准 ZIP（Deflate + CRC32）；固定时间戳使相同源码产生相同文件包。
// 文件名均来自上方白名单，根目录直接包含 index.html，不增加外层文件夹。
function zip(entries) {
  const local = [], central = [];
  let offset = 0;
  const crc32 = bytes => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  for (const [name, bytes] of entries) {
    const filename = Buffer.from(name, 'utf8');
    const compressed = zlib.deflateRawSync(bytes);
    const crc = crc32(bytes);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(8, 8);
    header.writeUInt16LE(33, 12); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressed.length, 18); header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(filename.length, 26);
    local.push(header, filename, compressed);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4); record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0x800, 8); record.writeUInt16LE(8, 10); record.writeUInt16LE(33, 14);
    record.writeUInt32LE(crc, 16); record.writeUInt32LE(compressed.length, 20);
    record.writeUInt32LE(bytes.length, 24); record.writeUInt16LE(filename.length, 28);
    record.writeUInt32LE(offset, 42); central.push(record, filename);
    offset += header.length + filename.length + compressed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

const entries = assets.map(name => [name, fs.readFileSync(path.join(root, 'prototype', name))]);
entries.find(([name]) => name === 'deployment-config.js')[1] = Buffer.from(
  "/* 公开体验版只使用浏览器计算与本地文件，不连接账户或云档案接口。 */\nwindow.YUNeuroConfig = Object.freeze({ cloudEnabled: false });\n"
);
const notice = entries.find(([name]) => name === 'THIRD_PARTY_NOTICES.md');
notice[1] = Buffer.from(notice[1].toString('utf8').replace(
  'Java、数据库驱动与本地工具的声明见[后端第三方说明](../backend/THIRD_PARTY_NOTICES.md)。',
  '本体验包不包含 Java 后端或数据库；相关声明见[完整源码仓库](https://gitee.com/xiao-qi729696442/chySDXX/blob/master/backend/THIRD_PARTY_NOTICES.md)。'
));
entries.push(['LICENSE', fs.readFileSync(path.join(root, 'LICENSE'))]);
// 项目站点可能挂在 /仓库名/ 下；错误页返回明确目录，避免跳到账号根站点。
entries.push(['404.html', Buffer.from('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>页面未找到 · YUNeuro</title><h1>页面未找到</h1><p>公开体验版支持浏览器实验与本地保存。</p><a href="' + basePath + '">返回 YUNeuro</a></html>')]);
if (target === 'github') {
  // 保留 _shared 等插件资源目录，不依赖 Jekyll 对源码的额外处理。
  entries.push(['.nojekyll', Buffer.alloc(0)]);
} else {
  entries.push(['_headers', Buffer.from('/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  Cache-Control: public, max-age=0, must-revalidate\n')]);
}

// 清理前确认绝对路径与实际路径均位于本项目，拒绝目录联接和符号链接。
fs.mkdirSync(output, { recursive: true });
if (fs.realpathSync(output) !== output || path.dirname(site) !== output) throw new Error('输出目录不在预期项目路径内。');
for (const target of [site, archive]) {
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('输出路径不能是链接：' + target);
}
fs.rmSync(site, { recursive: true, force: true });
fs.mkdirSync(site);
for (const [name, bytes] of entries) {
  const destination = path.join(site, name);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, bytes);
}
fs.writeFileSync(archive, zip(entries));
console.log('公开体验目录：' + site);
console.log((target === 'github' ? 'GitHub Pages 备份包：' : 'Cloudflare Pages 上传包：') + archive);
console.log(entries.length + ' 个运行及许可文件；未收录后端、数据库、凭据或验证脚本。');
