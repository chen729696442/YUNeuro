'use strict';

// Real HTTP/MySQL regression. Creates isolated random accounts; never clears existing data.
// Restart-only verification: node scripts/verify-backend.cjs --restart-check
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Engine = require('../prototype/engine.js');
const Suite = require('../prototype/experiments.js');

const baseURL = (process.env.TEST_API_BASE_URL || 'http://127.0.0.1:8081').replace(/\/$/, '');
const restartPath = path.join(__dirname, '..', '.local', 'backend-restart-check.json');
let passed = 0;
let activeCheck = '初始化';
class CheckError extends Error {}
function ensure(condition, message) { if (!condition) throw new CheckError(message); }
async function check(name, action) {
  activeCheck = name;
  await action(); passed++;
  console.log(`PASS ${name}`);
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
}
function equivalent(actual, expected) { return JSON.stringify(canonical(actual)) === JSON.stringify(canonical(expected)); }
function digest(value) { return crypto.createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }

class Client {
  constructor() { this.cookies = new Map(); this.csrfToken = null; this.csrfHeaderName = 'X-CSRF-TOKEN'; }
  async request(route, options = {}) {
    const method = options.method || 'GET';
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
    if (method !== 'GET' && options.csrf !== false && this.csrfToken) headers[this.csrfHeaderName] = options.csrfToken || this.csrfToken;
    let body;
    if (options.body !== undefined) {
      body = options.raw ? options.body : JSON.stringify(options.body);
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(baseURL + route, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const cookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie() : (response.headers.get('set-cookie') || '').split(/,(?=\s*[^;,\s]+=)/);
    for (const cookie of cookies) {
      const [pair] = cookie.split(';'), index = pair.indexOf('=');
      if (index < 1) continue;
      const name = pair.slice(0, index).trim(), value = pair.slice(index + 1).trim();
      if (value) this.cookies.set(name, value); else this.cookies.delete(name);
    }
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { /* A status assertion reports non-JSON errors safely. */ }
    return { status: response.status, data };
  }
  async session() {
    const response = await this.request('/api/auth/session');
    status(response, 200);
    ensure(response.data && typeof response.data.csrfToken === 'string' && response.data.csrfToken.length > 10, '会话未返回 CSRF token。');
    this.csrfToken = response.data.csrfToken;
    this.csrfHeaderName = response.data.csrfHeaderName;
    ensure(this.csrfHeaderName === 'X-CSRF-TOKEN', '会话 CSRF 请求头不符合合同。');
    return response.data;
  }
  async login(username, password) {
    await this.session();
    status(await this.request('/api/auth/login', {
      method: 'POST', raw: true, body: new URLSearchParams({ username, password }).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    }), 200);
    const session = await this.session();
    ensure(session.authenticated === true && session.user && session.user.username === username, '登录后会话身份不一致。');
  }
}
function status(response, expected) { ensure(response.status === expected, `HTTP 状态应为 ${expected}，实际为 ${response.status}。`); }
function newCredentials() {
  return { username: 'vfy_' + crypto.randomBytes(10).toString('hex'), password: 'Vfy!' + crypto.randomBytes(24).toString('base64url') };
}
function workbenchSnapshot() {
  const engine = Engine.create({ dataset: 'xor', hidden: [3], activation: 'tanh', learningRate: 0.08, loss: 'bce', seed: 42 });
  const observation = () => ({ ...engine.metrics('train'), validation: engine.metrics('validation') });
  const history = [observation()];
  for (let i = 0; i < 3; i++) engine.step();
  history.push(observation());
  engine.finalize();
  const state = engine.exportState();
  return { format: 'jianwei-experiment', formatVersion: 2, engineVersion: Engine.version, config: state.config, state, history, sampleIndex: 0 };
}
function comparisonSnapshot() {
  const controller = Suite.createComparison({ baseConfig: { dataset: 'outliers', hidden: [], activation: 'tanh', learningRate: 0.05, loss: 'mse', seed: 42 }, factor: 'loss', leftValue: 'mse', rightValue: 'mae' });
  const observation = () => { const report = controller.report(); return { step: report.step, left: report.left.scores, right: report.right.scores }; };
  const history = [observation()];
  controller.step(4); history.push(observation()); controller.finalize('right');
  return { format: 'jianwei-comparison', formatVersion: 1, engineVersion: Engine.version, controller: controller.exportState(), history, selectedSide: 'right', metric: 'valRMSE', testExposureCount: 1 };
}

async function restartCheck() {
  ensure(fs.existsSync(restartPath), '尚无重启验证凭据，请先完成完整集成检查。');
  const saved = JSON.parse(fs.readFileSync(restartPath, 'utf8'));
  const client = new Client();
  await check('重启后可重新登录原测试账号', async () => { await client.login(saved.username, saved.password); });
  await check('重启后实验及完整数值快照保持一致', async () => {
    const response = await client.request('/api/experiments/' + encodeURIComponent(saved.experimentId));
    status(response, 200);
    ensure(response.data.kind === saved.kind && response.data.source === 'browser-reported', '重启后存档元信息改变。');
    ensure(digest(response.data.snapshot) === saved.snapshotSha256, '重启后实验快照与首次保存不一致。');
  });
  await check('重启验证结束后注销会话', async () => { status(await client.request('/api/auth/logout', { method: 'POST' }), 200); });
}

async function fullCheck() {
  const anonymous = new Client(), owner = new Client(), stranger = new Client();
  const credentials = newCredentials(), strangerCredentials = newCredentials();
  const workbench = workbenchSnapshot(), comparison = comparisonSnapshot();
  const workbenchBody = { title: 'HTTP 回归 · 冻结工作台实验', kind: 'workbench', snapshot: workbench };
  const comparisonBody = { title: 'HTTP 回归 · MSE 与 MAE 对照', kind: 'comparison', snapshot: comparison };
  let workbenchId, comparisonId, firstToken, nextToken;

  await check('真实服务健康检查与匿名会话', async () => {
    const health = await anonymous.request('/api/health'); status(health, 200);
    ensure(health.data && health.data.status === 'ok', '健康检查未返回 ok。');
    const session = await anonymous.session(); ensure(session.authenticated === false && session.user === null, '初始会话不应已登录。');
  });
  await check('匿名写入与私有读取被拒绝，缺失 CSRF 被拒绝', async () => {
    status(await anonymous.request('/api/experiments', { method: 'POST', body: workbenchBody }), 401);
    status(await anonymous.request('/api/experiments', { method: 'POST', body: workbenchBody, csrf: false }), 403);
    status(await anonymous.request('/api/experiments'), 401);
  });
  await check('使用随机新账号注册，注册不自动建立登录态', async () => {
    await owner.session();
    status(await owner.request('/api/auth/register', { method: 'POST', body: credentials }), 201);
    ensure((await owner.session()).authenticated === false, '注册不应跳过显式登录。');
    status(await owner.request('/api/auth/register', { method: 'POST', body: credentials }), 409);
  });
  await check('错误密码拒绝，正确登录后刷新 CSRF 与身份', async () => {
    status(await owner.request('/api/auth/login', {
      method: 'POST', raw: true, body: new URLSearchParams({ username: credentials.username, password: 'intentionally-wrong' }).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    }), 401);
    await owner.login(credentials.username, credentials.password);
  });
  await check('登录后写入仍要求有效 CSRF token', async () => {
    status(await owner.request('/api/experiments', { method: 'POST', body: workbenchBody, csrf: false }), 403);
    status(await owner.request('/api/experiments', { method: 'POST', body: workbenchBody, csrfToken: 'invalid-csrf-token' }), 403);
  });
  await check('工作台完整冻结快照保存、读取及来源一致', async () => {
    const created = await owner.request('/api/experiments', { method: 'POST', body: workbenchBody }); status(created, 201);
    ensure(created.data && typeof created.data.id === 'string', '创建档案未返回 id。'); workbenchId = created.data.id;
    const detail = await owner.request('/api/experiments/' + workbenchId); status(detail, 200);
    ensure(detail.data.kind === 'workbench' && detail.data.source === 'browser-reported', '工作台档案元信息不符。');
    ensure(equivalent(detail.data.snapshot, workbench), '工作台数值快照往返发生变化。');
  });
  await check('对照档案保存、读取并保持单侧终评及双侧冻结语义', async () => {
    const created = await owner.request('/api/experiments', { method: 'POST', body: comparisonBody }); status(created, 201);
    comparisonId = created.data.id;
    const detail = await owner.request('/api/experiments/' + comparisonId); status(detail, 200);
    ensure(detail.data.kind === 'comparison' && detail.data.source === 'browser-reported', '对照档案元信息不符。');
    ensure(equivalent(detail.data.snapshot, comparison), '对照数值快照往返发生变化。');
    const restored = Suite.restoreComparison(detail.data.snapshot.controller);
    ensure(restored.left.locked && restored.right.locked && restored.report().selection.side === 'right', '保存后恢复丢失冻结或选择状态。');
  });
  await check('列表只展示当前账号档案', async () => {
    const list = await owner.request('/api/experiments'); status(list, 200);
    ensure(Array.isArray(list.data.items) && list.data.items.length === 2, '账号档案列表数量不符。');
    ensure(list.data.items.some(item => item.id === workbenchId) && list.data.items.some(item => item.id === comparisonId), '账号列表缺少新建档案。');
  });
  await check('第二随机账号无法读取、删除、分享或撤销他人档案', async () => {
    await stranger.session();
    status(await stranger.request('/api/auth/register', { method: 'POST', body: strangerCredentials }), 201);
    await stranger.login(strangerCredentials.username, strangerCredentials.password);
    status(await stranger.request('/api/experiments/' + workbenchId), 404);
    status(await stranger.request('/api/experiments/' + workbenchId, { method: 'DELETE' }), 404);
    status(await stranger.request('/api/experiments/' + workbenchId + '/share', { method: 'POST' }), 404);
    status(await stranger.request('/api/experiments/' + workbenchId + '/share', { method: 'DELETE' }), 404);
    const list = await stranger.request('/api/experiments'); status(list, 200);
    ensure(Array.isArray(list.data.items) && list.data.items.length === 0, '第二账号能看到不属于自己的档案。');
  });
  await check('公开分享可匿名读取，快照一致且无账号字段', async () => {
    const shared = await owner.request('/api/experiments/' + comparisonId + '/share', { method: 'POST' }); status(shared, 200);
    firstToken = shared.data.token;
    ensure(typeof firstToken === 'string' && /^[A-Za-z0-9_-]{43}$/.test(firstToken), '分享 token 强度或格式不符。');
    const repeated = await owner.request('/api/experiments/' + comparisonId + '/share', { method: 'POST' }); status(repeated, 200);
    ensure(repeated.data.token === firstToken, '重复分享应返回当前有效链接。');
    const sharedSnapshot = await anonymous.request('/api/shares/' + firstToken); status(sharedSnapshot, 200);
    ensure(equivalent(sharedSnapshot.data.snapshot, comparison), '公开快照与分享时快照不符。');
    ensure(sharedSnapshot.data.source === 'browser-reported', '公开结果缺少浏览器上报来源标记。');
    ensure(equivalent(Object.keys(sharedSnapshot.data).sort(), ['title', 'kind', 'snapshot', 'createdAt', 'source'].sort()), '公开接口出现不应公开的字段。');
    const serialized = JSON.stringify(sharedSnapshot.data);
    ensure(!serialized.includes(credentials.username) && !serialized.includes(strangerCredentials.username) && !serialized.includes(credentials.password), '公开结果泄露账号信息。');
  });
  await check('公共分享接口只读，匿名不能修改或删除分享', async () => {
    status(await anonymous.request('/api/shares/' + firstToken, { method: 'POST', body: comparisonBody }), 405);
    status(await anonymous.request('/api/shares/' + firstToken, { method: 'DELETE' }), 405);
    status(await anonymous.request('/api/shares/' + firstToken), 200);
  });
  await check('撤销后立即返回 404，重新分享生成新 token', async () => {
    status(await owner.request('/api/experiments/' + comparisonId + '/share', { method: 'DELETE' }), 204);
    status(await anonymous.request('/api/shares/' + firstToken), 404);
    const shared = await owner.request('/api/experiments/' + comparisonId + '/share', { method: 'POST' }); status(shared, 200);
    nextToken = shared.data.token;
    ensure(nextToken !== firstToken, '重新分享不得复用已经撤销的 token。');
    status(await anonymous.request('/api/shares/' + firstToken), 404);
    status(await anonymous.request('/api/shares/' + nextToken), 200);
  });
  await check('删除档案级联撤销分享，私有和公开路径均返回 404', async () => {
    status(await owner.request('/api/experiments/' + comparisonId, { method: 'DELETE' }), 204);
    status(await owner.request('/api/experiments/' + comparisonId), 404);
    status(await anonymous.request('/api/shares/' + nextToken), 404);
  });
  await check('畸形 JSON、错误版本、错配状态及非法名称均被拒绝', async () => {
    status(await owner.request('/api/experiments', { method: 'POST', raw: true, body: '{"title":' }), 400);
    const badVersion = structuredClone(workbenchBody); badVersion.snapshot.engineVersion = 'unsupported';
    status(await owner.request('/api/experiments', { method: 'POST', body: badVersion }), 400);
    const badState = structuredClone(comparisonBody); badState.snapshot.controller.right.stepCount += 1;
    status(await owner.request('/api/experiments', { method: 'POST', body: badState }), 400);
    status(await owner.request('/api/experiments', { method: 'POST', body: { ...workbenchBody, title: '非法\n名称' } }), 400);
  });
  await check('超过快照大小与请求总大小上限的 JSON 均返回 413', async () => {
    const largeSnapshot = { ...workbenchBody, snapshot: { ...workbench, padding: 'x'.repeat(960 * 1024) } };
    ensure(Buffer.byteLength(JSON.stringify(largeSnapshot)) < 1024 * 1024, '快照大小测试必须低于总请求限制。');
    status(await owner.request('/api/experiments', { method: 'POST', body: largeSnapshot }), 413);
    const largeRequest = { ...workbenchBody, padding: 'x'.repeat(1024 * 1024 + 1) };
    status(await owner.request('/api/experiments', { method: 'POST', body: largeRequest }), 413);
  });
  await check('拒绝请求不产生多余档案，保留一份用于服务重启验证', async () => {
    const list = await owner.request('/api/experiments'); status(list, 200);
    ensure(list.data.items.length === 1 && list.data.items[0].id === workbenchId, '失败请求或删除操作留下意外档案。');
    fs.mkdirSync(path.dirname(restartPath), { recursive: true });
    fs.writeFileSync(restartPath, JSON.stringify({
      baseURL, username: credentials.username, password: credentials.password, experimentId: workbenchId,
      kind: 'workbench', snapshotSha256: digest(workbench), expectedStep: workbench.state.stepCount,
      expectedFinalized: workbench.state.finalized, createdAt: new Date().toISOString()
    }, null, 2) + '\n', { mode: 0o600 });
  });
  await check('注销会话后无法继续访问私有档案', async () => {
    status(await owner.request('/api/auth/logout', { method: 'POST' }), 200);
    status(await owner.request('/api/experiments/' + workbenchId), 401);
    status(await stranger.request('/api/auth/logout', { method: 'POST' }), 200);
  });
}

(async () => {
  if (process.argv.includes('--restart-check')) await restartCheck(); else await fullCheck();
  console.log(`\n${passed}/${passed} backend HTTP checks passed.`);
})().catch(error => {
  // Never print request bodies, cookie values, tokens, usernames, passwords, or credential files.
  console.error(`FAIL ${activeCheck}: ${error instanceof CheckError ? error.message : error.name || '执行失败'}。`);
  process.exitCode = 1;
});
