# FGC 服务端中间件

用 Node.js 24+ 在应用根运行 `fgc middleware init`，新源码位于 `.fgc/middleware`。下文保留旧项目的独立命令示例。使用分组命令时请把 --project 指向应用根目录。

## 安装与旧目录新建

使用统一发布包 `fgc-cli`。以下 PowerShell 示例从业务项目根目录运行。

```powershell
npm install --save-dev --save-exact fgc-cli@preview
$cli = '.\node_modules\.bin\fgc-middleware.cmd'
& $cli init --assembly-name Example.Server --version 1.0.0.0
& $cli build
& $cli test
& $cli pack
```

所有命令都支持 `--project <目录>`，直接指向 `.fgc-middleware`。默认取当前目录下的同名目录，在该目录内调用时直接使用当前目录。新建和导入要求目标为空或不存在。

模板目标为 `net8.0`，需要支持 .NET 8 的 SDK、ASP.NET Core 8 运行时及活字格 12 的 `GrapeCity.Forguncy.ServerApi.dll`。安装在其他位置时，将环境变量 `ForguncyBinPath` 设为实际的 `Website\bin` 路径。默认打包及自定义脚本需要 PowerShell 7 (`pwsh`)。离线构建须另备 .NET 目标包及业务依赖。

模板通过 `MiddlewareInjector` 注册请求中间件，写入请求上下文后调用下游。运行 `dev` 持续监听并重新构建，按 Ctrl+C 结束。`test` 启动独立控制台测试，检查标记及下游调用次数。实际宿主加载和请求行为需要在活字格中另行验证。

## 导入已有源码

仅处理可信项目。导入会调用 MSBuild 读取项目属性，其他命令会加载可执行配置，预演也会加载。先检查源目录，移出私密内容和运行环境配置。

```powershell
& $cli import D:\Source\Example --server-project Server/Server.csproj --build-script build.ps1
```

从独立目录复制源码并保留相对结构。仅有一个工程时可省略 `--server-project`。直接传入 csproj 文件时只复制其所在目录，跨目录引用应从共同父目录导入。导入排除构建物、备份、常见私钥、环境文件、appsettings 和部分运行配置，同时保留并追加 Git 忽略规则。文件名和 PEM 标记无法识别所有敏感内容，请复核导入结果。使用 `--name`、`--assembly-name`、`--version` 可覆盖推断值。

生成的 `forguncy.config.mjs` 使用默认导出。路径相对项目目录，程序集名省略 DLL 后缀，版本为四段数字。

```js
export default {
  name: "Example",
  serverProject: "Server/Server.csproj",
  assemblyName: "Example.Server",
  version: "1.0.0.0",
  testProject: "Tests/Tests.csproj",
};
```

- 无脚本时，`build` 和 `pack` 使用 Release 构建，复制主 DLL 到 `artifacts/<assemblyName>.dll`。`pack` 另生成仅含主 DLL 的版本 ZIP。`testProject` 指向可由 `dotnet run` 启动的测试工程，缺少该项时 `test` 失败。
- 可配置 `buildScript: "build.ps1"`。四个动作都从项目目录执行 `pwsh -NoProfile -File <脚本> <动作>`，失败须返回非零退出码。脚本负责版本、测试和特殊依赖的打包。`build` 和 `pack` 成功后，CLI 从服务端工程目录的 `bin/Release/net8.0` 复制主 DLL 到 `artifacts`。

## 部署

```powershell
& $cli inspect-deployment
& $cli sync
& $cli sync --apply
& $cli rollback --backup <备份标识>
& $cli rollback --backup <备份标识> --apply
```

默认目标是与 `.fgc-middleware` 相邻的 `CustomApi`，可用 `--target` 指定绝对运行目录。同步只处理主 DLL。其他依赖须按业务项目的发布约定部署。同步与回退默认预演，核对目标和哈希后才使用 `--apply`。回退使用同步返回的备份标识，首次安装的回退会移除该 DLL。


在源码目录执行 `node --test`。具备 .NET 和 pwsh 时运行导入与自定义脚本用例，另有 ServerApi 时编译并测试真实模板。
