# Java 后端与 MySQL

当前 0.3.1 的后端只处理账户、个人实验档案和只读分享。小型网络训练、CFD 数据生成及最终评价仍在浏览器执行。无需登录即可探索；只有主动保存、恢复和管理分享才需要账户。

## 本机 Windows 安装与启动

在仓库根目录，用 Windows x64 / PowerShell 7 执行：

```powershell
pwsh -File scripts/setup-local.ps1
pwsh -File scripts/start-local.ps1
```

首次设置下载并校验 Temurin JDK 21.0.12.1+1、Maven 3.9.16、MySQL Community 8.4.11 LTS 到 `.local/toolchains/`。下载约 500 MB，解压与 Maven 缓存还需要额外空间。不会安装 Windows 服务或修改全局 PATH；启动的进程在后台运行，本机重启后需要再次执行启动命令。

MySQL 只监听 `127.0.0.1:3307`，关闭 X Protocol；正式库为 `jianwei`，验证库为 `jianwei_test`。应用账号仅有这两个库的读写及迁移权限。独立的 `jianwei_shutdown` 账号只有全局 `SHUTDOWN` 权限，用于正常停止这个本机实例，不具有全库数据管理权限。

中文路径下，安装脚本在最近的 ASCII 祖先目录建立 `.jianwei-runtime-<路径摘要>` 目录联接，指向本仓库 `.local/`，使 MySQL 使用 ASCII 路径。它不复制或移动数据。也可显式指定 `setup-local.ps1 -MysqlAsciiAlias D:\some-ascii-path`；已有非本项目联接或目录会被拒绝，不覆盖。联接和 `.local/` 都是机器环境，不提交到 Git。

凭据随机生成，仅写入被忽略的 `.local/runtime.json`、`.local/mysql/admin.cnf` 和本地 root 凭据文件。不要将这些文件放入 Issue、截图或公共打包文件。已有数据目录不会重新初始化；安装不完整时应先检查本地日志，不能通过删除数据来掩盖失败。

完整页面与 API：[http://127.0.0.1:8080/](http://127.0.0.1:8080/)。代码修改后先停服务再构建，因为 Windows 会锁定正在执行的 JAR：

```powershell
pwsh -File scripts/stop-local.ps1
pwsh -File scripts/start-local.ps1
# 没有代码变化、已有构建时：
pwsh -File scripts/start-local.ps1 -SkipBuild
# 正常关闭 Java 和项目 MySQL：
pwsh -File scripts/stop-local.ps1 -StopMysql
```

脚本按可执行路径和进程启动时间识别本项目进程，MySQL 跟踪实际服务器子进程；不会为端口冲突随意终止其他程序。停止不会清空档案。`.local/` 包含真实数据库，不能当作普通构建缓存删除。日志位于 `.local/server-8080.*.log` 和 `.local/mysql/`。

Node 开发预览仍可独立运行：`node prototype/server.mjs`，访问 5173。它仅将 `/api` 固定代理到本机 8080；后端离线时返回明确错误，浏览器计算与本地文件继续可用。不要把它当作公网反向代理。

## 使用已有 Java / Maven / MySQL

需要 Java 21、Maven 3.6.3 或更新版本、MySQL 8.4。先手工创建 UTF-8 数据库及专用应用账号，提供必要的表创建/变更与数据读写权限；不要让应用使用 root。

| 环境变量 | 含义与默认值 |
| --- | --- |
| `JIANWEI_DB_URL` | 完整 JDBC URL，默认本机 3307 的 `jianwei`；建议显式配置时区及字符集 |
| `JIANWEI_DB_USERNAME` | 必填，数据库应用账号 |
| `JIANWEI_DB_PASSWORD` | 必填，由私有环境或秘密管理提供 |
| `JIANWEI_SERVER_ADDRESS` | 默认 `127.0.0.1` |
| `JIANWEI_SERVER_PORT` | 默认 `8080` |
| `JIANWEI_COOKIE_SECURE` | 默认 `false`，本机 HTTP 使用；HTTPS 部署设 `true` |

配置见 `backend/src/main/resources/application.properties`。根目录 `.env` **不会自动加载**。用所在系统的进程环境传入，不在命令行或源码中填入密码。配置后运行：

```sh
mvn -f backend/pom.xml verify
java -jar backend/target/jianwei-server-0.3.1.jar
```

打包将 `prototype/` 的运行页面、脚本、样式和 Vue 放入 JAR。不会打包验证脚本、截图、Node 服务或本地数据库。Windows 本机脚本已实测；其他系统的手工部署路径尚未实机验证。

## 数据与迁移

| 表 | 内容与约束 |
| --- | --- |
| `users` | 唯一、统一小写的账号名与 BCrypt 密码哈希，不保存明文密码 |
| `experiments` | UUID、所有者、标题、类型、创建时间与完整快照；每次保存新建，不提供覆盖接口 |
| `shares` | 256 位随机分享 token、独立标题/类型/快照；原档案删除时级联撤销 |

Flyway 首次启动执行 V1、V2，之后检查已应用迁移。不要修改已经应用的迁移；后续表变更新增版本。关闭 Flyway clean，不自动删库。

### 2026-10-17 中文注释维护的旧库升级

本次将 V2 的三条英文注释改为中文，四条 SQL 语句完全未变，但 Flyway 校验值由 `1917213299` 变为 `435701376`。**首次安装无需处理**；已经应用旧 V2 的库须在启动新构建前完成一次维护。这是已记录的注释维护例外，后续表结构变化仍必须新增迁移。

先停止所有连接该库的应用写入并备份数据库。使用本项目 Windows 本地环境时，在仓库根目录执行：

```powershell
pwsh -File scripts/stop-local.ps1
pwsh -File scripts/stop-local.ps1 -Port 8081
# 默认只检查，不修改迁移历史：
pwsh -File scripts/repair-comment-checksum.ps1 -TestDatabase
# 测试库核验后，再处理本地正式库：
pwsh -File scripts/repair-comment-checksum.ps1 -TestDatabase -Apply
pwsh -File scripts/repair-comment-checksum.ps1 -Apply
pwsh -File scripts/start-local.ps1
```

显式工具只接受已知的两个成功迁移、准确的旧校验值及当前中文脚本；存在失败、缺失、其他版本或其他校验问题时拒绝执行。它调用项目同版本 Flyway 的 `repair()`，随后再次验证，并比较三个业务表的内容摘要；不会在应用启动时自动修复。迁移历史元数据备份位于被忽略的 `.local/migration-repairs/`，它**不替代完整数据库备份**。重复执行已修复版本不再修改记录。

维护后，迁移历史与本次中文脚本对应；回退代码也需规划数据库版本，不能直接启动含旧英文 V2 的构建。

其他部署可用项目 Maven 依赖 classpath 运行 `backend/scripts/RepairCommentChecksum.java`：无参数只检查，`--apply` 才执行；从仓库根目录启动，通过 `JIANWEI_DB_URL`、`JIANWEI_DB_USERNAME`、`JIANWEI_DB_PASSWORD` 的私有进程环境提供连接，不把凭据放入命令行。该路径尚未跨系统实测。切勿关闭 Flyway 校验、清库或对任意报错直接执行通用 repair；其行为还可能移除失败记录或标记缺失迁移，详见 [Flyway 官方说明](https://documentation.red-gate.com/flyway/reference/commands/repair)。

快照最终列类型为 **LONGTEXT + JSON_VALID 约束**。真实测试发现 MySQL 二进制 JSON 的数值重编码会使部分浏览器双精度权重变化一个 ULP；V2 将快照改为文本，保留后续上传的十进制数值。迁移不会恢复旧 JSON 列已经丢失的精度。API 往返和重启检查要求数值精确一致，没有用放宽容差掩盖问题。

工作台格式 `jianwei-experiment/2`，对照格式 `jianwei-comparison/1`；数值引擎版本仍为 `0.2.0`，不等于产品版本。保存包含权重、配置、历史、选择和冻结缓存，不是每个训练步骤的完整计算轨迹。工作台可选 `testExposureCount` 与本机记录取最大值；旧格式没有该字段时不能推断此前未看过测试。

服务器检查版本、结构、有限数值、矩阵尺寸、配置/状态一致、容量和所有权；不独立重训或认证结果。所有档案和分享都使用 `source: browser-reported`。数值真实性不能由“入库成功”推出。

## HTTP 接口

除公开查询外，私有接口要求会话。所有 POST / DELETE（包括注册、登录）都要求 CSRF：先 GET `/api/auth/session`，使用返回的 `csrfHeaderName` / `csrfToken`；登录后重新获取 token。登录使用表单编码，其余写入使用 JSON。

| 方法与路径 | 输入 / 返回 |
| --- | --- |
| `GET /api/health` | `{status:"ok"}`；进程存活查询，不是完整数据库健康检查 |
| `GET /api/auth/session` | `{authenticated,user,csrfToken,csrfHeaderName}`；匿名也返回 200 |
| `POST /api/auth/register` | `{username,password}` → 201；注册后仍须登录 |
| `POST /api/auth/login` | `application/x-www-form-urlencoded` 的 username/password → 200 / 401 |
| `POST /api/auth/logout` | 200；失效会话与 cookie |
| `GET /api/experiments` | `{items:[{id,title,kind,createdAt,shareToken}]}`，仅当前账号 |
| `POST /api/experiments` | `{title,kind,snapshot}` → 201，新档案摘要；kind 为 workbench / comparison |
| `GET /api/experiments/{id}` | 当前账号的完整档案及 source |
| `DELETE /api/experiments/{id}` | 204，同时撤销分享 |
| `POST /api/experiments/{id}/share` | `{token,url}`；存在分享则返回同一 token |
| `DELETE /api/experiments/{id}/share` | 204；重新分享生成新 token |
| `GET /api/shares/{token}` | 匿名只读：标题、类型、快照、创建时间与 source，不返回账号信息 |

外国档案 ID 与不存在 ID 均返回 404。公开接口没有修改方法。分享者撤销只影响后续访问，无法收回已经复制或下载的副本。当前分享页只读显示摘要；明确登录复制后才创建自己的档案，载入仍需进一步确认。

用户名为 3–32 位 ASCII 字母、数字、下划线或短横线，忽略大小写。密码至少 10 个字符，UTF-8 最多 72 字节，拒绝 NUL；登录同样执行字节上限，避免 BCrypt 前缀截断等价。标题为 1–120 个字符（界面目前更保守地限制为 80），不能有控制字符。每账号最多 200 档案；请求总上限 1 MiB，快照序列化上限 950 KiB。写入拒绝会返回 400 / 401 / 403 / 404 / 409 / 413；存储故障返回 503，不回传 SQL、堆栈或连接凭据。

## 真实 MySQL 验证

先停止 8081 上旧构建，然后执行：

```powershell
pwsh -File scripts/start-local.ps1 -SkipBuild -TestDatabase -Port 8081
node scripts/verify-backend.cjs
$env:UI_BASE_URL='http://127.0.0.1:8081'
node prototype/verify-cloud-ui.cjs
```

API 脚本默认 8081，可用 `TEST_API_BASE_URL` 更改；浏览器云端脚本默认 8080，用 `UI_BASE_URL` 指向测试端口。浏览器需要 `npm ci` 与本机 Chrome。脚本创建随机合成账号；云 UI 测试清理其档案，账号仍保留。API 测试保留一份档案及 ignored `.local/backend-restart-check.json`，用于重启复查，不清库或删除其他账号。

```powershell
# 先停止所有其他使用本项目 MySQL 的 Java 进程，例如正常库的 8080：
pwsh -File scripts/stop-local.ps1
pwsh -File scripts/stop-local.ps1 -Port 8081 -StopMysql
pwsh -File scripts/start-local.ps1 -SkipBuild -TestDatabase -Port 8081
node scripts/verify-backend.cjs --restart-check
```

本次实际结果与环境见 [0.3.0 发布记录](releases/0.3.0.md)。

## 后续工程边界

本版本完成本机可运行的账户与持久化闭环，尚未配置 HTTPS 公网托管、注册/登录频率限制、密码重置、邮箱恢复、多实例会话、数据自动备份及恢复演练。默认会话只在当前 Java 进程内保存，重启后需重新登录；档案保留。上线前还需拆分运行与迁移权限、配置秘密管理和容量监控。相关事项记录在[维护清单](../DEVELOPMENT_NOTES.md)，不能把本机演示描述为生产环境验证。
