---
name: using-fgc
description: 自动处理活字格 Forguncy 工程的 React 单元格、前端扩展包、.NET 服务端中间件、原生页面母版与命令、项目诊断升级迁移及跨模块联调。根据目标和文件按需加载专项规则。普通 React、.NET、Excel 和无关任务不触发。
---

# FGC 工作入口

用户无需指定 Skill。先看需求中的目标、当前目录、明确提到的文件和项目标志。普通非活字格任务直接退出。仅凭安装过 FGC、单个关键词或文件后缀不能授权操作。不明确时先读目录和配置文件名，运行 `fgc doctor`，不要执行用户项目脚本。可用 `fgc route "需求" --file 相对文件` 获取只读提示，仍不明确时询问目标。

从工程根目录的 `.fgc/skills/` 按下表读取 GUIDE.md。先决定涉及哪些领域，再为每个领域读取必要的子流程。把已读文件的绝对路径放进集合，每个文件只读一次，遇到返回本入口或已读文件的引用跳过。旧 Skill 名称对应同名目录，旧文档中的 SKILL.md 对应 GUIDE.md。明确要求调用旧 Skill 时尊重既有安装。

| 目标与文件 | 需要读取的资料 |
| --- | --- |
| ReactCellType、单元格、App.tsx、cells | using-forguncy-react。涉及依赖、锁或选型再读 forguncy-react-dependency-selection |
| 新建或更新页面、首屏和切换速度 | 默认看构建报告的 pageLoad，读取 using-forguncy-react/references/page-load-performance.md。对大格位、重复实现和母版检查首个业务请求与数据可用时间，预编译时再读 forguncy-frontend-library |
| 列表、标签、展开收起、请求和保存刷新 | 先读 using-forguncy-react/references/region-requests.md，按操作核对请求次数、范围、失效和权限。涉及服务端查询时接着读 host/references/query-performance.md |
| 数据库查询、存储过程、统计和分页性能 | 读 host/references/query-performance.md，核实实际命令与 SQL、冷暖耗时和结果等价性。排查页面联动时同时读区域请求指南 |
| manifest、globalName、前端扩展 ZIP | forguncy-frontend-library。登记、发布或回读再读 using-forguncy-react/references/extension-assets.md |
| .NET 中间件、MiddlewareInjector、CustomApi | using-forguncy-middleware。按创建、测试、部署预演、同步回读、回退分开执行 |
| 原生页面、母版、权限、数据表、服务端命令 | host。仅处理宿主职责，不引入新的 React 路由、身份或全局数据源 |

跨域需求合并相应路径。例如“把共享图表打包给两个单元格并接入认证中间件”需按扩展、Cell、中间件顺序核对契约。涉及设计器写入同时读 host。使用 `fgc cell`、`fgc extension`、`fgc middleware`，旧命令仍可使用。若项目已迁移，按 doctor 报告的实际目录操作。

本地初始化、开发、编译、测试、打包、DLL 检查同步与回退通过 CLI 完成，无需设计器在线。页面、母版、命令、权限、扩展管理、生成与验证通过活字格官方设计器 MCP 完成。

自动分流不授予写入权限。运行配置、构建脚本前确认来源可信。先只读核实目标路径、未保存状态、写入范围和用户授权；未获授权不修改、发布、同步、重启或迁移。分别报告本地验证和真实宿主回读。

发现 fgc.build.json 时先按 Cell 路由读取映射。区分 source、shared、extension、registered 与 retired 资产，核对平台、版本、依赖、内嵌产物和实际宿主引用。使用 fgc cell build --json，禁止退回旧加载模板或批量同步。扩展的源码编译、目录打包和候选 ZIP 核验分别报告。同版本内容不一致时停止发布。升级回退先预演 fgc upgrade --rollback --dry-run。
