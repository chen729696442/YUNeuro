/* 账户界面为可选能力：匿名探索与本地计算不依赖服务端会话。 */
(function (root) {
  'use strict';
  const copy = value => JSON.parse(JSON.stringify(value));
  root.CloudUiMixin = {
    data() {
      return { cloud: { status: 'checking', user: null, busy: '', error: '', info: '', items: [], loaded: false, section: 'files', authMode: 'login', auth: { username: '', password: '', confirmation: '' }, draftTitle: '', pendingLoad: null, pendingDelete: null, share: null, shareLoading: false, shareError: '', shareUnavailable: false, sharedCopiedId: null, pendingCopy: false, fallbackLink: '', shareLinks: {} } };
    },
    computed: {
      cloudEnabled() { return root.JianweiCloud.enabled; },
      cloudCanSaveComparison() { return this.cloudEnabled && this.view === 'compare'; },
      cloudSharedSummary() {
        const shared = this.cloud.share;
        if (!shared) return [];
        const s = shared.snapshot || {}, comparison = shared.kind === 'comparison';
        const c = comparison ? s.controller?.options?.baseConfig || {} : s.config || {};
        const state = comparison ? s.controller?.left || {} : s.state || {};
        return [
          { label: '实验类型', value: comparison ? '受控对照实验' : '网络工作台' },
          { label: '任务数据', value: { circle: '环形分类', xor: '异或分类', spiral: '螺旋分类', regression: '函数回归', outliers: '离群点回归', cfd: 'CFD 速度代理' }[c.dataset] || c.dataset || '未记录' },
          { label: '训练步数', value: Number.isInteger(state.stepCount) ? state.stepCount + ' 步' : '未记录' },
          { label: '参数状态', value: (comparison ? s.controller?.status === 'finalized' : state.finalized) ? '已冻结，含原有终评记录' : '未冻结，尚未终评' },
          { label: '随机种子', value: c.seed === undefined ? '未记录' : String(c.seed) },
          { label: '已记录的测试查看', value: Number.isInteger(s.testExposureCount) ? s.testExposureCount + ' 次（浏览器报告）' : '旧快照未记录，不能据此判定未见测试' },
          { label: '计算来源', value: '浏览器提交，服务器未独立核验' },
        ];
      },
    },
    watch: {
      modal(value, old) { if (old === 'cloud' && value !== 'cloud') { this.cloud.auth.password = ''; this.cloud.auth.confirmation = ''; } },
    },
    methods: {
      initializeCloud() {
        // 静态站没有会话与分享接口，带分享参数访问也只展示说明，不尝试连接。
        if (!this.cloudEnabled) {
          this.cloud.status = 'disabled';
          this.cloud.shareUnavailable = new URLSearchParams(location.search).has('share');
          return;
        }
        this.refreshCloudSession(false);
        const token = new URLSearchParams(location.search).get('share');
        if (token) this.loadPublicShare(token);
      },
      async refreshCloudSession(showErrors = true) {
        if (!this.cloudEnabled) return false;
        try {
          const session = await root.JianweiCloud.session();
          this.cloud.user = session.authenticated ? session.user : null;
          this.cloud.status = 'online';
          return true;
        } catch (error) { if (showErrors) this.cloudFailure(error); else this.cloud.status = 'offline'; return false; }
      },
      cloudFailure(error) {
        this.cloud.error = error.message || '操作失败，请稍后再试。';
        // 认证失效只清除账户视图，不清除本地模型；网络故障也不触发实验重置。
        if (error.status === 401 || error.status === 403) {
          this.cloud.user = null; this.cloud.items = []; this.cloud.loaded = false;
          root.JianweiCloud.csrfToken = null;
        }
        if (error.status === 0 || error.status === 502 || error.status === 503) this.cloud.status = 'offline';
      },
      async cloudAction(name, action) {
        if (!this.cloudEnabled) return;
        // 同一窗口内串行执行写操作，防止快速连击造成重复保存、删除或分享。
        if (this.cloud.busy) return;
        this.cloud.busy = name; this.cloud.error = ''; this.cloud.info = ''; this.cloud.fallbackLink = '';
        try { await action(); } catch (error) { this.cloudFailure(error); } finally { this.cloud.busy = ''; }
      },
      async openCloud(section = 'files') {
        if (!this.cloudEnabled) return;
        this.fontPanelOpen = false;
        this.cloud.section = section === 'shared' && this.cloud.share ? 'shared' : 'files';
        this.modal = 'cloud'; this.cloud.error = ''; this.cloud.info = ''; this.cloud.pendingLoad = null; this.cloud.pendingDelete = null;
        if (!this.cloud.draftTitle) this.cloud.draftTitle = this.view === 'compare' ? '我的对照实验' : this.datasetTitle() + ' · ' + this.activationName;
        await this.cloudAction('连接中', async () => { if (await this.refreshCloudSession()) { if (this.cloud.user) await this.refreshCloudList(); } });
      },
      async refreshCloudList() {
        const response = await root.JianweiCloud.list();
        this.cloud.items = Array.isArray(response.items) ? response.items : [];
        this.cloud.loaded = true; this.cloud.status = 'online';
      },
      reloadCloudList() { return this.cloudAction('刷新中', () => this.refreshCloudList()); },
      setCloudAuthMode(mode) {
        this.cloud.authMode = mode; this.cloud.error = ''; this.cloud.info = '';
        this.cloud.auth.password = ''; this.cloud.auth.confirmation = '';
      },
      submitCloudAuth() {
        return this.cloudAction(this.cloud.authMode === 'register' ? '注册中' : '登录中', async () => {
          const auth = this.cloud.auth, username = auth.username.trim(), password = auth.password;
          if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) throw new Error('用户名需为 3–32 个英文字母、数字、下划线或短横线。');
          if (password.length < 10 || new TextEncoder().encode(password).length > 72 || password.includes('\0')) throw new Error('密码至少 10 个字符，UTF-8 编码不超过 72 字节，且不能包含空字符。');
          if (this.cloud.authMode === 'register') {
            if (password !== auth.confirmation) throw new Error('两次输入的密码不一致。');
            await root.JianweiCloud.register(username, password);
            this.cloud.authMode = 'login'; this.cloud.info = '注册成功，请使用刚创建的账号登录。';
          } else {
            let session;
            try { session = await root.JianweiCloud.login(username, password); }
            catch (error) { if (error.status === 401) throw new Error('用户名或密码不正确，请重新输入。'); throw error; }
            this.cloud.user = session.user; this.cloud.status = 'online';
            await this.refreshCloudList();
            if (this.cloud.pendingCopy && this.cloud.share) { this.cloud.section = 'shared'; this.cloud.info = '已登录，请点击“复制到我的实验”保存这份分享。'; }
            else this.cloud.info = '已登录，云档案可跨设备保存和恢复。';
          }
          auth.password = ''; auth.confirmation = '';
        });
      },
      logoutCloud() {
        return this.cloudAction('退出中', async () => {
          await root.JianweiCloud.logout();
          this.cloud.user = null; this.cloud.items = []; this.cloud.loaded = false;
          this.cloud.pendingLoad = null; this.cloud.pendingDelete = null; this.cloud.sharedCopiedId = null; this.cloud.shareLinks = {};
          await this.refreshCloudSession(); this.cloud.info = '已退出。当前本地实验保留，可继续匿名探索。';
        });
      },
      saveCloudExperiment(kind) {
        return this.cloudAction('保存中', async () => {
          if (!this.cloud.user) throw new Error('请先登录，再保存个人云端实验。');
          const title = this.cloud.draftTitle.trim();
          if (!title || title.length > 80) throw new Error('请填写 1–80 个字符的实验名称。');
          let snapshot;
          if (kind === 'comparison') {
            const component = this.$refs.comparisonLab;
            if (!component?.exportCloudSnapshot) throw new Error('请先打开对照实验，再保存当前对照。');
            snapshot = component.exportCloudSnapshot();
          } else {
            snapshot = this.snapshot();
            snapshot.testExposureCount = Math.min(2147483647, Math.max(0, Math.floor(Number(this.readTestExposure()) || 0), Math.floor(Number(this.testExposure) || 0)));
          }
          await root.JianweiCloud.save({ title, kind, snapshot });
          await this.refreshCloudList(); this.cloud.info = '已保存新的云端档案，当前实验保持不变。';
        });
      },
      askLoadCloud(item) { this.cloud.pendingLoad = item.id; this.cloud.pendingDelete = null; this.cloud.error = ''; this.cloud.info = ''; },
      loadCloudExperiment(item) {
        return this.cloudAction('载入中', async () => {
          const record = await root.JianweiCloud.get(item.id);
          if (record.kind === 'comparison') {
            // 切换视图前先校验控制器状态，避免无效记录导致当前对照实验被组件卸载。
            root.ExperimentSuite.restoreComparison(record.snapshot.controller);
            const previousView = this.view;
            this.view = 'compare';
            await this.$nextTick();
            try {
              if (!this.$refs.comparisonLab?.restoreCloudSnapshot) throw new Error('对照实验组件尚未就绪，请重试。');
              this.$refs.comparisonLab.restoreCloudSnapshot(copy(record.snapshot));
            } catch (error) { this.view = previousView; throw error; }
            this.pause();
            this.modal = '';
          } else {
            const count = record.snapshot.testExposureCount === undefined ? 0 : record.snapshot.testExposureCount;
            if (!Number.isInteger(count) || count < 0 || count > 2147483647) throw new Error('实验的测试查看记录无效，未载入快照。');
            this.restore(copy(record.snapshot));
            this.mergeCloudTestExposure(count);
          }
          this.cloud.pendingLoad = null;
          this.notify('已载入云端实验；原有冻结与终评状态已保留。');
        });
      },
      mergeCloudTestExposure(count) {
        // 取本机、云快照与冻结状态要求的最大值，防止载入旧档案掩盖已查看测试集的事实。
        // 这仍是浏览器报告的记录，不是防篡改审计或独立的未见测试证明。
        const localCount = Math.min(2147483647, Math.max(0, Math.floor(Number(this.readTestExposure()) || 0)));
        const merged = Math.max(localCount, count, this.finalized ? 1 : 0);
        this.testExposure = merged;
        if (!merged) return;
        try {
          let map = JSON.parse(localStorage.getItem('jianwei-test-exposure') || '{}');
          if (!map || typeof map !== 'object' || Array.isArray(map)) map = {};
          const key = [this.config.dataset, this.config.seed, this.splitInfo.dataVersion, this.splitInfo.splitVersion].join(':');
          map[key] = merged; localStorage.setItem('jianwei-test-exposure', JSON.stringify(map));
        } catch { /* 本地存储不可用时，当前页面仍在内存中保留合并后的保守计数。 */ }
      },
      deleteCloudExperiment(item) {
        return this.cloudAction('删除中', async () => {
          await root.JianweiCloud.remove(item.id); await this.refreshCloudList();
          this.cloud.pendingDelete = null;
          if (this.cloud.sharedCopiedId === item.id) this.cloud.sharedCopiedId = null;
          this.cloud.info = '已删除云端档案及其分享链接。当前本地实验保持不变。';
        });
      },
      createCloudShare(item) {
        return this.cloudAction('创建分享中', async () => {
          const result = await root.JianweiCloud.createShare(item.id);
          this.$set(this.cloud.shareLinks, item.id, result.token);
          await this.refreshCloudList();
          this.cloud.info = '只读分享已创建。持有链接的人可查看并复制这份快照，后续本地训练不会修改分享。';
        });
      },
      revokeCloudShare(item) {
        return this.cloudAction('撤销中', async () => {
          await root.JianweiCloud.revokeShare(item.id);
          this.$delete(this.cloud.shareLinks, item.id); await this.refreshCloudList();
          this.cloud.info = '分享链接已撤销，已被他人复制的独立档案不受影响。';
        });
      },
      cloudShareLink(item) {
        if (!this.cloudEnabled) return '';
        const token = this.cloud.shareLinks[item.id] || item.shareToken;
        if (!token) return '';
        const url = new URL(location.pathname, location.origin); url.searchParams.set('share', token); return url.href;
      },
      async copyCloudLink(item) {
        const link = this.cloudShareLink(item); if (!link) return;
        try { await navigator.clipboard.writeText(link); this.cloud.info = '分享链接已复制。'; this.cloud.fallbackLink = ''; }
        catch { this.cloud.fallbackLink = link; this.cloud.info = '浏览器未允许复制，请在下面选择并复制链接。'; }
      },
      async loadPublicShare(token) {
        if (!this.cloudEnabled) { this.cloud.shareUnavailable = true; return; }
        // 打开分享只读取摘要，不自动恢复模型、训练或再次触发最终评估。
        this.cloud.section = 'shared'; this.modal = 'cloud'; this.cloud.shareLoading = true; this.cloud.shareError = '';
        try {
          if (!/^[A-Za-z0-9_-]{16,160}$/.test(token)) throw new Error('分享链接无效，请检查完整链接。');
          this.cloud.share = await root.JianweiCloud.share(token);
        } catch (error) { this.cloud.shareError = error.message || '无法读取分享，链接可能已撤销。'; }
        finally { this.cloud.shareLoading = false; }
      },
      copyPublicShare() {
        if (!this.cloudEnabled) return;
        if (!this.cloud.user) {
          this.cloud.pendingCopy = true; this.cloud.section = 'files'; this.cloud.authMode = 'login';
          this.cloud.info = '请登录后将分享复制到个人云档案。匿名仍可查看这份摘要。'; return;
        }
        return this.cloudAction('复制中', async () => {
          const share = this.cloud.share; if (!share) throw new Error('分享内容尚未加载。');
          const title = (share.title + '（副本）').slice(0, 80);
          // 先创建接收者自己的独立档案；是否载入由接收者另行决定，原分享保持不变。
          const saved = await root.JianweiCloud.save({ title, kind: share.kind, snapshot: copy(share.snapshot) });
          await this.refreshCloudList(); this.cloud.sharedCopiedId = saved.id; this.cloud.pendingCopy = false;
          this.cloud.info = '已复制到你的云档案。需要继续训练时，请载入这份副本。';
        });
      },
      showCopiedShare() { this.cloud.section = 'files'; this.cloud.pendingLoad = this.cloud.sharedCopiedId; },
      cloudDate(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? String(value || '') : date.toLocaleString('zh-CN', { hour12: false }); },
    },
  };
  Vue.component('cloud-workspace', {
    computed: { vm() { return this.$root; } },
    template: `<div class="cloud-workspace">
      <div class="cloud-tabs" role="group" aria-label="云端实验内容"><button :class="{active:vm.cloud.section==='files'}" @click="vm.cloud.section='files'">我的云档案</button><button v-if="vm.cloud.share||vm.cloud.shareLoading||vm.cloud.shareError" :class="{active:vm.cloud.section==='shared'}" @click="vm.cloud.section='shared'">收到的分享</button></div>
      <div v-if="vm.cloud.error" class="cloud-alert" role="alert">{{vm.cloud.error}}<button v-if="vm.cloud.status==='offline'" @click="vm.openCloud(vm.cloud.section)" :disabled="!!vm.cloud.busy">重新连接</button></div>
      <div v-if="vm.cloud.info" class="cloud-alert info" role="status">{{vm.cloud.info}}</div>
      <div v-if="vm.cloud.fallbackLink" class="cloud-copy-row"><label for="cloud-copy-link">分享链接</label><input id="cloud-copy-link" class="cloud-copy-field" readonly :value="vm.cloud.fallbackLink" @focus="$event.target.select()"></div>
      <template v-if="vm.cloud.section==='shared'">
        <p v-if="vm.cloud.shareLoading" class="cloud-loading" role="status">正在读取只读分享…</p>
        <div v-else-if="vm.cloud.shareError" class="cloud-alert cloud-share-error" role="alert">{{vm.cloud.shareError}}</div>
        <template v-else-if="vm.cloud.share">
          <div class="cloud-share-heading"><span class="cloud-readonly">只读快照</span><h3>{{vm.cloud.share.title}}</h3></div>
          <p>分享于 {{vm.cloudDate(vm.cloud.share.createdAt)}}。查看分享不会载入、训练或重新评估模型，也不会覆盖你的当前实验。</p>
          <dl class="cloud-summary"><div v-for="entry in vm.cloudSharedSummary" :key="entry.label"><dt>{{entry.label}}</dt><dd>{{entry.value}}</dd></div></dl>
          <div class="cloud-share-copy"><p>要继续探索，请先复制到自己的云档案，再载入副本。原作者的档案保持不变。</p><button v-if="!vm.cloud.sharedCopiedId" class="button primary" @click="vm.copyPublicShare" :disabled="!!vm.cloud.busy">{{vm.cloud.busy==='复制中'?'正在复制…':'复制到我的实验'}}</button><button v-else class="button primary" @click="vm.showCopiedShare">查看我的副本并载入</button></div>
          <p class="cloud-privacy">这些配置与结果由浏览器提交，服务器仅保存记录，未独立复算。快照不是对泛化能力或 CFD 工程可靠性的认证。</p>
        </template>
      </template>
      <template v-else>
        <template v-if="!vm.cloud.user">
          <div class="cloud-anonymous">浏览页面、训练与查看案例无需登录。账号用于保存、恢复与分享个人云端实验。</div>
          <div class="cloud-auth-layout"><div class="cloud-auth-intro"><h3>把一次探索保存下来</h3><p>本地实验继续在浏览器计算。点击保存时，才会将实验配置、参数和记录上传到你的个人云档案。</p><ul><li>在其他设备恢复实验</li><li>保留训练与终评冻结状态</li><li>创建可撤销的只读分享</li></ul></div>
          <form class="cloud-auth-form" @submit.prevent="vm.submitCloudAuth">
            <div class="cloud-field"><label for="cloud-username">用户名</label><input id="cloud-username" v-model="vm.cloud.auth.username" autocomplete="username" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="32" pattern="[A-Za-z0-9_\\-]{3,32}" :disabled="!!vm.cloud.busy"><small>3–32 个英文字母、数字、下划线或短横线，忽略大小写。</small></div>
            <div class="cloud-field"><label for="cloud-password">密码</label><input id="cloud-password" v-model="vm.cloud.auth.password" type="password" :autocomplete="vm.cloud.authMode==='register'?'new-password':'current-password'" required minlength="10" maxlength="72" :disabled="!!vm.cloud.busy"><small v-if="vm.cloud.authMode==='register'">至少 10 个字符，UTF-8 不超过 72 字节。中文通常占 3 字节。</small></div>
            <div v-if="vm.cloud.authMode==='register'" class="cloud-field"><label for="cloud-confirm-password">确认密码</label><input id="cloud-confirm-password" v-model="vm.cloud.auth.confirmation" type="password" autocomplete="new-password" required minlength="10" maxlength="72" :disabled="!!vm.cloud.busy"></div>
            <button class="button primary" type="submit" :disabled="!!vm.cloud.busy">{{vm.cloud.busy|| (vm.cloud.authMode==='register'?'注册账号':'登录')}}</button>
            <div class="cloud-auth-switch"><span>{{vm.cloud.authMode==='register'?'已有账号？':'还没有账号？'}}</span><button type="button" :disabled="!!vm.cloud.busy" @click="vm.setCloudAuthMode(vm.cloud.authMode==='register'?'login':'register')">{{vm.cloud.authMode==='register'?'去登录':'创建账号'}}</button></div>
          </form></div>
          <p class="cloud-account-note">当前版本暂不提供找回密码，请妥善保存账号信息。</p>
        </template>
        <template v-else>
          <div class="cloud-session"><span>当前账号 <strong>{{vm.cloud.user.username}}</strong></span><button class="text-button" @click="vm.logoutCloud" :disabled="!!vm.cloud.busy">退出登录</button></div>
          <form class="cloud-save" @submit.prevent="vm.saveCloudExperiment(vm.cloudCanSaveComparison?'comparison':'workbench')"><div class="cloud-field"><label for="cloud-title">新档案名称</label><input id="cloud-title" v-model="vm.cloud.draftTitle" required maxlength="80" :disabled="!!vm.cloud.busy" placeholder="为这次探索起一个名字"></div><div class="cloud-save-actions"><button class="button primary" type="button" @click="vm.saveCloudExperiment('workbench')" :disabled="!!vm.cloud.busy">保存当前工作台</button><button v-if="vm.cloudCanSaveComparison" class="button" type="button" @click="vm.saveCloudExperiment('comparison')" :disabled="!!vm.cloud.busy">保存当前对照</button></div><p class="cloud-save-note">每次保存生成一份新档案，包含参数、真实曲线与原有终评状态。{{vm.cloudCanSaveComparison?'工作台和对照实验分别保存。':'如需保存对照，请先进入对照实验再打开此窗口。'}}</p></form>
          <div class="cloud-list-heading"><h3>已保存的实验 · {{vm.cloud.items.length}}</h3><button class="text-button" @click="vm.reloadCloudList" :disabled="!!vm.cloud.busy">刷新档案</button></div>
          <p v-if="vm.cloud.busy" class="cloud-loading" role="status">{{vm.cloud.busy}}…</p>
          <div v-if="vm.cloud.loaded&&!vm.cloud.items.length" class="cloud-empty"><strong>还没有云端档案</strong><p>填写名称，保存当前工作台或对照实验。</p></div>
          <article v-for="item in vm.cloud.items" :key="item.id" class="cloud-record" :data-cloud-id="item.id"><div class="cloud-record-heading"><div><div class="cloud-record-title">{{item.title}}</div><div class="cloud-record-meta">{{item.kind==='comparison'?'对照实验':'网络工作台'}} · {{vm.cloudDate(item.createdAt)}}</div></div><span v-if="vm.cloudShareLink(item)" class="cloud-share-state">已开启只读分享</span></div><div class="cloud-record-actions"><button class="button" @click="vm.askLoadCloud(item)" :disabled="!!vm.cloud.busy">载入</button><template v-if="vm.cloudShareLink(item)"><button class="button" @click="vm.copyCloudLink(item)" :disabled="!!vm.cloud.busy">复制分享链接</button><button class="button" @click="vm.revokeCloudShare(item)" :disabled="!!vm.cloud.busy">撤销分享</button></template><button v-else class="button" @click="vm.createCloudShare(item)" :disabled="!!vm.cloud.busy">创建只读分享</button><button class="button cloud-danger" @click="vm.cloud.pendingDelete=item.id;vm.cloud.pendingLoad=null" :disabled="!!vm.cloud.busy">删除</button></div>
          <div v-if="vm.cloud.pendingLoad===item.id" class="cloud-confirm"><p>载入会替换{{item.kind==='comparison'?'当前对照实验':'当前工作台'}}。请先保存需要保留的本地进度；冻结模型会保持冻结。</p><button class="button primary" @click="vm.loadCloudExperiment(item)" :disabled="!!vm.cloud.busy">载入并替换当前实验</button><button class="button" @click="vm.cloud.pendingLoad=null" :disabled="!!vm.cloud.busy">取消</button></div>
          <div v-if="vm.cloud.pendingDelete===item.id" class="cloud-confirm"><p>删除后无法从云端恢复，该档案的分享链接也会失效。</p><button class="button cloud-danger" @click="vm.deleteCloudExperiment(item)" :disabled="!!vm.cloud.busy">确认删除档案</button><button class="button" @click="vm.cloud.pendingDelete=null" :disabled="!!vm.cloud.busy">取消</button></div></article>
          <p class="cloud-privacy">仅保存你主动上传的快照，不自动上传训练过程。分享链接持有者可查看并复制，请勿在实验名称中填写个人隐私。</p>
        </template>
      </template>
    </div>`,
  });
})(window);
