(function (root) {
  'use strict';
  const plugins = root.YUNModelPlugins = root.YUNModelPlugins || {};
  const scripts = new Map();
  function script(url) {
    if (!/^models\/[a-zA-Z0-9_./-]+\.js$/.test(url) || url.split('/').includes('..')) return Promise.reject(new Error('插件资源路径无效。'));
    if (!scripts.has(url)) scripts.set(url, new Promise((resolve,reject) => {
      const node = document.createElement('script'); node.src = url;
      node.onload = resolve;
      node.onerror = () => { scripts.delete(url); node.remove(); reject(new Error('模型资源加载失败，请刷新或检查本地服务：' + url)); };
      document.head.appendChild(node);
    }));
    return scripts.get(url);
  }
  root.YUNModelRegistry = {
    list: () => (root.YUNModelCatalog || []).slice(),
    async load(id) {
      const descriptor = this.list().find(item => item.id === id);
      if (!descriptor || descriptor.protocolVersion !== 1) throw new Error('模型不存在或协议版本不兼容。');
      for (const dependency of descriptor.dependencies || []) await script(dependency);
      await script(descriptor.entry);
      const plugin = plugins[id];
      if (!plugin || typeof plugin.create !== 'function') throw new Error('插件没有提供模型会话工厂。');
      return { descriptor, plugin };
    }
  };
})(window);
