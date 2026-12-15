---
name: using-forguncy-middleware
description: 在业务项目的 .fgc/middleware 中新建、导入、开发、构建、测试或打包活字格 .NET 服务端中间件，并用 fgc middleware CLI 检查部署、预演同步和回退。
---

# 活字格服务端中间件

先定位用户指定的业务项目根目录。源码、测试、配置、构建产物和备份归该项目管理。工具包提供命令和模板。每个项目单独绑定，禁止复用另一个项目的配置或备份。

新项目使用 `fgc middleware` 和 `.fgc/middleware`，目标为应用根目录的 CustomApi。旧命令保持可用。设计器操作使用官方活字格 MCP，先校验目标和授权。

## 建立项目

使用 Node.js 24 或更高版本及支持 .NET 8 的 SDK。检查模板的 `ForguncyBinPath` 是否指向含 `GrapeCity.Forguncy.ServerApi.dll` 的活字格程序集目录。只运行来源可信且已审阅的项目。配置模块、MSBuild、测试及自定义脚本都可能执行代码，部署预演也会加载配置。

下面的 PowerShell 示例从业务项目根目录执行，使用已安装的 `fgc middleware` 命令。

```powershell
$project = (Get-Location).Path
$target = Join-Path (Get-Location) 'CustomApi'
```

已有 `.fgc/middleware/forguncy.config.mjs` 或 `.fgc-middleware/forguncy.config.mjs` 时，先读配置和项目约定，跳过初始化。新建时只选以下一种方式，目标目录必须为空或尚未创建。

- 新项目执行 `fgc middleware init --project $project --assembly-name Example.Server`。
- 迁入已有源码前，确认来源目录独立且不含密钥或部署私有配置。执行 `fgc middleware import 'D:\Source\Example' --server-project 'Server/Server.csproj' --project $project`。有多个工程时明确选择服务端工程。需要沿用自定义构建流程时，可传来源目录内相对路径 `--build-script 'build.ps1'`，先审核脚本执行的各个动作。

核对配置中的程序集名（省略 DLL 后缀）、四段版本号、服务端工程和测试入口。保留原项目的接口、权限、依赖和测试约定。密钥通过项目已有的安全渠道提供，不写入模板、工具参数或对话。

## 开发和验证

按需运行 `fgc middleware dev --project $project` 做本地开发。结束持续运行的开发进程后，依次执行以下命令，任一步失败时先查看本地诊断。

```powershell
fgc middleware build --project $project
fgc middleware test --project $project
fgc middleware pack --project $project
```

检查 `artifacts` 下的 DLL 和发布包，核实测试实际覆盖的入口及依赖。单独说明本地验证和真实活字格运行时验证的范围。

## 检查、同步和回退

1. 核实运行目录和程序集。运行 `fgc middleware inspect-deployment --project $project --target $target` 和 `fgc middleware sync --project $project --target $target`。检查状态、当前与候选 SHA-256。缺少产物先构建，无变化时结束。
2. 向用户说明目标、文件及预期变化。仅在明确授权该次写入后，给相同同步命令添加 `--apply`。核对返回的 `applied` 和 `backup`。重新检查部署并按业务要求验证运行时。
3. 需要恢复时，令 `$backup` 为该项目此次同步返回的备份路径或标识。先运行 `fgc middleware rollback --project $project --target $target --backup $backup`。首次安装的回退可能移除 DLL。核对预演并取得回退授权后再加 `--apply`，随后复查。目标变化或备份校验失败时停止写入，重新核对。
