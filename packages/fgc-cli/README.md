# FGC · 活字格开发工具链

Node.js 24+。在应用根目录安装 `npm install -D --save-exact fgc-cli@preview`，下文命令使用 npm exec 或项目 PATH。Cell 宿主、页面、数据和权限由活字格管理。React 只管理单元格内部交互。

```sh
npx fgc init
npx fgc doctor
npx fgc cell init --name hello --page Home --address A1
npx fgc cell build
npx fgc extension init
npm install --prefix .fgc/extensions/workbench-pages
npx fgc extension build
npx fgc extension publish
npx fgc middleware init --assembly-name Example.Server
npx fgc middleware build
npx fgc middleware test
npx fgc middleware pack
```

分组命令的 `--project` 指向应用根。新项目提交 .fgc/forguncy.config.mjs、cells、extensions、middleware 源码、锁、workspace.json、skills 及 .agents/skills/using-fgc。单独忽略构建缓存、node_modules、部署备份和密钥。不要整体忽略 .fgc。现有 .fgc/release 与缓存保留。

客户端需支持项目级 .agents/skills 并信任项目。重新打开会话后可自动发现 using-fgc。按自然语言和文件按需阅读 .fgc/skills 下的指南。客户端是否实际选中由模型决定。可用 `fgc route "核对活字格页面权限"` 查看只读建议。保留旧项目显式 Skill。安装目标版本后运行 `fgc upgrade --dry-run`、`fgc upgrade` 和 `fgc doctor`，核对受管文件及版本。遇到本地编辑先人工合并。

旧项目先运行 `fgc migrate`，确认路径再加 `--apply`。原位登记 .fgc-cell 和 .fgc-middleware，不移动源码、配置或锁。备份存放在 .fgc/migrations/adopt-v1.json。先预演 `fgc migrate --rollback` 再加 `--apply`，受管文件变化会阻止回退，先保存改动并还原迁移时版本。旧命令 fgc-cell 和 fgc-middleware 仍以各自源码目录为 --project。保留 fgc-cell/runtime 导入，在严格依赖隔离项目中显式安装 fgc-cell@0.1.0-preview.8。

本地操作无需设计器。服务端需要 .NET 8 SDK 和匹配版本的活字格程序集。既有源码用 `fgc middleware import <目录>`，开发用 dev。用 inspect-deployment、sync、rollback --backup <备份> 核对 --target <CustomApi目录>，sync 和 rollback 默认预演。仅对可信工程和授权目标添加 --apply。上线另行安排停机与回读，工具不代为重启。详见安装后的 .fgc/skills/using-forguncy-middleware/GUIDE.md。

设计器页面、母版、命令、权限、扩展管理及工程生成使用官方活字格 MCP。先 `fgc designer inspect --expected-project <绝对路径> --json` 核对工程和未保存状态。用可信端口模块 `fgc cell sync --port ./port.mjs` 或 `fgc extension publish --apply --port ./port.mjs --expected-project <绝对路径>`，模块相对 Cell 配置目录，导出 port，提供官方客户端对应的工程检查、读写及保存方法。扩展内容变化先升级版本。发布预演只检查本地清单。真实页面仍须另行运行验证。
