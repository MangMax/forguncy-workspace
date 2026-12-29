import { test } from "../middleware-project/test-api.mjs";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { layout, manage } from "./workspace.mjs";
import { route } from "./src/route.mjs";

function project(t) {
  const root = fs.mkdtempSync(join(tmpdir(), "fgc-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
test("natural language routes only relevant guides once", () => {
  for (const [request, files, project, expected] of [
    ["活字格单元格怎么选择依赖", [], false, ["cell"]],
    ["打包前端扩展", [], true, ["extension"]],
    ["优化所有页面加载速度", [], true, ["cell", "extension"]],
    ["展开、收起一列导致整个表重新加载", [], true, ["cell", "host"]],
    ["假分页与重复请求", [".fgc-cell/App.tsx"], false, ["cell", "host"]],
    ["优化活字格数据库慢查询", [], false, ["host"]],
    ["慢查询", [], false, []],
    ["普通 React 重复请求", [], true, []],
    ["普通 React 首屏慢", [], true, []],
    ["核对登录失效", [".fgc-middleware/Server/A.cs"], false, ["middleware"]],
    ["修改母版权限", [], true, ["host"]],
    ["把共享图表打包给两个单元格并接入认证中间件", [], true, ["cell", "extension", "middleware"]],
    ["修复这个组件", [".fgc-cell\\App.tsx"], false, ["cell"]],
    ["构建", [], true, ["inspect"]],
    ["Excel 单元格求和", [], true, []],
    ["搭建普通 React 页面", [], true, []],
    ["修复中间件", [], false, []],
  ]) {
    const result = route(request, files, project);
    assert.deepEqual(result.domains, expected, request);
    assert.equal(result.guides.length, new Set(result.guides).size);
    assert.equal(result.readOnly, true);
  }
});
test("migration is additive, reversible and preserves cache, user instructions and source", async (t) => {
  for (const legacy of [[".fgc-cell", ".fgc-middleware"], [".fgc-middleware"], [".fgc-cell"]]) {
    const root = project(t);
    for (const dir of [...legacy, ".fgc/release", ".agents/skills/old"]) {
      fs.mkdirSync(join(root, dir), { recursive: true });
      fs.writeFileSync(join(root, dir, "sentinel"), "untouched");
    }
    fs.writeFileSync(join(root, "AGENTS.md"), "user");
    const tree = () => fs.readdirSync(root, { recursive: true }).sort();
    const before = tree();
    await manage(layout(root), "migrate");
    assert.deepEqual(tree(), before);
    await manage(layout(root), "migrate", true);
    assert.equal((await manage(layout(root), "doctor")).ok, true);
    assert.deepEqual((await manage(layout(root), "migrate", true)).changes, []);
    assert.deepEqual((await manage(layout(root), "upgrade", true)).changes, []);
    assert.equal(tree().filter((x) => x.endsWith("SKILL.md")).length, 1);
    await manage(layout(root), "migrate", true, true);
    assert.deepEqual(tree(), before);
    assert.equal(fs.readFileSync(join(root, "AGENTS.md"), "utf8"), "user");
  }
});
test("doctor and upgrade detect drift and protect local edits", async (t) => {
  const root = project(t);
  await manage(layout(root), "init", true);
  const entry = join(root, ".agents/skills/using-fgc/SKILL.md");
  fs.unlinkSync(entry);
  assert.equal((await manage(layout(root), "doctor")).ok, false);
  await manage(layout(root), "upgrade", true);
  fs.appendFileSync(entry, "user");
  await assert.rejects(manage(layout(root), "upgrade", true), /modified files/);
  assert.ok(fs.readFileSync(entry, "utf8").endsWith("user"));
});
