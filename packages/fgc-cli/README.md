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

## 声明式批量构建

在 doctor 报告的 Cell 目录中，将 `fgc.build.json` 与 `forguncy.config.mjs` 并排存放。保留原配置中的每个 `cells[id].target` 页面和格位，按相同 id 声明构建方式。以下示例复用源码，单独登记由宿主维护的格位。

```json
{
  "schema": 1,
  "platforms": { "desktop": ["src/desktop"], "mobile": ["src/mobile"] },
  "profiles": { "base": { "platform": "desktop", "css": ["src/theme.css"] } },
  "targets": {
    "summary": { "kind": "shared", "entry": "src/Overview.tsx", "profile": "base", "props": { "mode": "summary" } },
    "detail": { "kind": "shared", "entry": "src/Overview.tsx", "profile": "base", "props": { "mode": "detail" } },
    "nav": { "kind": "registered", "reason": "母版原生命令管理导航" }
  },
  "assets": {
    "old": { "status": "retired", "reason": "已逐页核对内嵌替换", "replacedBy": ["summary", "detail"] }
  }
}
```

- 运行 `fgc cell build --json`。独立源码用 source，默认导出名 App，可用 export 指定。props 覆盖同名宿主参数。共享页面扩展入口用 `{"kind":"extension","library":"reports","page":"summary","requires":["ui"]}`，只生成调用扩展 render 的短入口，并保持前置依赖顺序。仅登记项必须说明原因。逐项核对覆盖范围、重复格位、平台和字节预算，默认 131072 字节，单项可设置 maxBytes。产物和报告存入 Cell 目录下的 `.fgc/artifacts`，按 SHA-256 回读。存在拒绝项时退出码为 1。批量模式仅构建，禁止使用旧入口同步，仍需核对实际页面事件、权限和扩展加载顺序。
- React 由宿主提供。inline 以 npm 包名映射到安装的确切版本。工作区成员按 pnpm 工作区图识别。stylex 为 true 时从项目加载 Babel、TypeScript 和 React 预设及 StyleX 插件。aliases 只映射本地源码相对路径。flags 只接受大写布尔开关，如 `"flags":{"DETAIL":true}`，在源码中读取 `__FGC_DETAIL__`。旧构建可用 typeof 判断开关存在性。数据模块可用 select 按文件精简导出的 JSON 对象。例如 `"select":{"src/data.ts":{"binding":"data","keys":["summary"]}}`。也可用 items 的 field、by、value 匹配嵌套列表，或用 retain 的 field、keys 仅在指定条目中保留大字段。保留配置与依赖锁，勿对不可信工程运行构建。
- libraries 用扩展 id 映射到 `{"version":"1.0.0","global":"Charts"}`，必须与 extensions/assets.json 一致。imports 以精确包名或相对 Cell 根目录的源文件名映射到 `{"global":"Charts","member":"Plot"}`，factory 可指定导出控件的无参方法。用 requires 列出额外的宿主加载依赖。active 资产用 files 列出 path 和 sha256，可指定 root 为 UserFile 从应用资源目录回读，或声明 version 和 manifest 指向 files.json，从应用 UserFile/fgc-cell/assets 下按 id 和版本回读。retired 仅在已确认宿主停用旧入口后声明，工具核验全部替代项已编译。
- 已受管扩展可在 extensions 下按 id 声明 version 和 entry（导出页面组件），或 version 和 directory（标准三文件目录）。`fgc extension build --library demo-ui` 分别执行源码编译或确定性打包，`--candidate dist/test.zip` 只核验另一个 ZIP。工具不会调度清单里的自定义脚本。同版本不同内容拒绝发布，新版本只写候选文件，先审查并单独登记后才能发布。
- 迁移先运行 `fgc migrate`、`fgc migrate --apply`，再添加声明与源码。回退时撤销项目声明补丁，使用执行升级时的 CLI 运行 `fgc upgrade --rollback --dry-run` 和 `fgc upgrade --rollback`，再按需执行 `fgc migrate --rollback --apply`。若文件已被编辑，先核对差异。工具保留业务源码、配置、锁和产物。旧项目可使用公开入口 `fgc-cli/compiler` 与 `fgc-cli/extension-mappings`。
