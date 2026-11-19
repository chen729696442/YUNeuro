'use strict';
// 多模型数值与协议核验；不启动服务或访问测试库。
const { spawnSync } = require('node:child_process');
const path = require('node:path');
for (const name of ['core','cnn','sequence','pinn','contract','graph-mapping','tensor-mapping','learning']) {
  const filename = path.join(__dirname,'../prototype/verify-model-'+name+'.cjs');
  const result = spawnSync(process.execPath,[filename],{stdio:'inherit'});
  if(result.status!==0)process.exit(result.status||1);
}
