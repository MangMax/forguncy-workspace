// Read-only intent classification. A route is guidance, never a grant of permission.
export function route(text, files = [], project = false) {
  const input = text.toLowerCase();
  const host = /活字格|forguncy|\bfgc(?:-cell|-middleware)?\b/.test(input);
  const context = files.join(" ").toLowerCase().replaceAll("\\", "/");
  if (
    /非活字格/.test(input) ||
    (!host && /excel|spring boot|express 中间件|普通 react/.test(input))
  )
    return { domains: [], guides: [], readOnly: true };
  const evidence =
    project ||
    host ||
    /(?:^|\/)\.fgc(?:[/-]|$)|frontendlibraries|reactcelltype|middlewareinjector/.test(context);
  const domains = new Set();
  const guides = new Set();
  const add = (name, ...rules) => {
    domains.add(name);
    for (const rule of rules) guides.add(rule);
  };
  if (evidence && /首屏|加载速度|加载慢|页面.{0,8}(慢|性能|预编译)|重复编译|薄入口|page[- ]load|slow navigation|page runtime/.test(input)) {
    add("cell", "using-forguncy-react");
    add("extension", "forguncy-frontend-library");
  }
  if (
    (/reactcelltype|fgc-cell|\.fgc-cell|单元格|格子|\bcell\b/.test(input) &&
      (evidence || /reactcelltype|fgc-cell/.test(input))) ||
    (evidence &&
      /reactcelltype|fgc-cell|fgc\.build\.json|批量内嵌|\.fgc\/cells\/|react\s*(页面|组件)|\bcell[s]?\//.test(
        input + " " + context,
      ))
  ) {
    add("cell", "using-forguncy-react");
    if (/依赖|npm|包选型|lock|dependency/.test(input))
      guides.add("forguncy-react-dependency-selection");
  }
  if (
    /frontendlibraries|extensions\/|共享.*打包|前端扩展|扩展包|globalname|\bextension\b/.test(
      input + " " + context,
    ) &&
    (evidence || /frontendlibraries/.test(input))
  )
    add("extension", "forguncy-frontend-library");
  if (
    /middlewareinjector|fgc-middleware/.test(input) ||
    (evidence && /中间件|middleware|customapi|\.csproj/.test(input + " " + context))
  )
    add("middleware", "using-forguncy-middleware");
  if (
    evidence &&
    /原生|母版|页面权限|权限设置|页面生成|生成页面|服务端命令|数据表|设计器|native|servercommands|masterpages/.test(
      input + " " + context,
    )
  )
    add("host", "host");
  if (
    !domains.size &&
    evidence &&
    /同步|构建|项目|升级|迁移|部署|发布|初始化|sync|build|upgrade|migrate/.test(input)
  )
    add("inspect");
  return { domains: [...domains], guides: [...guides], readOnly: true };
}
