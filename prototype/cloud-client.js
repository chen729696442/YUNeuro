/* 同源接口客户端：会话由浏览器 Cookie 管理，密码与会话凭证不写入本地存储。 */
(function (root) {
  'use strict';
  // 只有显式关闭才禁用云端，旧的完整服务部署继续保持原有行为。
  const cloudEnabled = !root.YUNeuroConfig || root.YUNeuroConfig.cloudEnabled !== false;
  class CloudError extends Error {
    constructor(message, status) { super(message); this.name = 'CloudError'; this.status = status || 0; }
  }
  const client = {
    get enabled() { return cloudEnabled; },
    csrfToken: null,
    csrfHeaderName: 'X-CSRF-TOKEN',
    async request(path, options = {}) {
      // 公开体验版不连接后端；直接调用客户端也不能产生接口请求。
      if (!cloudEnabled) throw new CloudError('公开体验版不提供账号、云档案与云分享。请使用本地保存或导出 JSON。', 0);
      const controller = new AbortController(); let timeout;
      const method = options.method || 'GET', headers = { Accept: 'application/json', ...options.headers };
      // 写操作携带当前会话的 CSRF 令牌；缺少令牌时先获取会话，不自行拼装认证凭证。
      if (method !== 'GET' && method !== 'HEAD') {
        if (!this.csrfToken) await this.session();
        headers[this.csrfHeaderName] = this.csrfToken;
      }
      try {
        timeout = setTimeout(() => controller.abort(), 15000);
        const response = await fetch('/api' + path, { ...options, method, headers, credentials: 'same-origin', signal: controller.signal });
        let body = null;
        if (response.status !== 204) {
          const contentType = response.headers.get('content-type') || '';
          if (contentType.includes('application/json')) body = await response.json();
        }
        if (!response.ok) {
          const messages = { 401: '登录已失效或尚未登录，请重新登录。', 403: '会话校验已过期，请重新登录后再试。', 404: '未找到记录，可能已被删除或撤销。', 409: '用户名已被使用，请换一个用户名。', 413: '实验记录过大，请缩短训练历史后再保存。', 429: '操作过于频繁，请稍后再试。', 502: '无法连接云端服务，请启动 Java 完整服务后重试。本地实验仍可继续。', 503: '云端服务暂不可用，请检查 Java 完整服务和数据库。本地实验仍可继续。' };
          const serverMessage = body && typeof body.message === 'string' ? body.message : null;
          if (response.status === 404 && !body) throw new CloudError('云端服务未启动。请启动 Java 完整服务使用云端功能；当前页面仍可进行本地实验。', 0);
          throw new CloudError(serverMessage || messages[response.status] || '云端请求失败，请稍后重试。', response.status);
        }
        if (method === 'GET' && response.status !== 204 && !body) throw new CloudError('云端服务未启动。请启动 Java 完整服务使用云端功能；当前页面仍可进行本地实验。', 0);
        return body;
      } catch (error) {
        if (error instanceof CloudError) throw error;
        // 超时只表示客户端未收到结果，服务端可能已保存；不自动重试，以免创建重复档案。
        throw new CloudError(error.name === 'AbortError' ? '请求超时。请刷新云档案确认操作结果后再重试。' : '无法连接云端服务。请检查 Java 服务是否启动；本地实验仍可继续。', 0);
      } finally { clearTimeout(timeout); }
    },
    async session() {
      const state = await this.request('/auth/session');
      this.csrfToken = state.csrfToken;
      this.csrfHeaderName = state.csrfHeaderName || 'X-CSRF-TOKEN';
      return state;
    },
    register(username, password) { return this.request('/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) }); },
    async login(username, password) {
      await this.session();
      await this.request('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username, password }).toString() });
      // 登录成功后服务端会轮换会话及 CSRF 状态，必须重新获取，不能沿用登录前的令牌。
      this.csrfToken = null;
      return this.session();
    },
    async logout() { await this.request('/auth/logout', { method: 'POST' }); this.csrfToken = null; },
    list() { return this.request('/experiments'); },
    get(id) { return this.request('/experiments/' + encodeURIComponent(id)); },
    save(record) { return this.request('/experiments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record) }); },
    remove(id) { return this.request('/experiments/' + encodeURIComponent(id), { method: 'DELETE' }); },
    createShare(id) { return this.request('/experiments/' + encodeURIComponent(id) + '/share', { method: 'POST' }); },
    revokeShare(id) { return this.request('/experiments/' + encodeURIComponent(id) + '/share', { method: 'DELETE' }); },
    share(token) { return this.request('/shares/' + encodeURIComponent(token)); },
  };
  root.JianweiCloud = client;
})(window);
