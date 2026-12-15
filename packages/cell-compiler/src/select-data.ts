// Artifact contract #6. Reduce literal data before bundling, without loading a second runtime module.
import { parse } from "@babel/parser";

export interface DataSelection {
  readonly binding: string;
  readonly keys?: readonly string[];
  readonly items?: { field: string; by: string; value: string };
  readonly retain?: { field: string; keys: readonly string[] };
}

/** Narrow an exported JSON literal without importing or executing its module. */
export function selectData(source: string, selection: DataSelection): string {
  const { binding, keys, items, retain } = selection;
  if ([keys, items, retain].filter(Boolean).length !== 1) throw Error("Choose one data selection");
  const ast = parse(source, { sourceType: "module", plugins: ["typescript"] });
  for (const node of ast.program.body) {
    if (
      node.type !== "ExportNamedDeclaration" ||
      node.declaration?.type !== "VariableDeclaration" ||
      node.declaration.kind !== "const"
    )
      continue;
    for (const { id, init } of node.declaration.declarations) {
      if (id.type !== "Identifier" || id.name !== binding || init?.type !== "ObjectExpression")
        continue;
      const { start, end } = init;
      if (start == null || end == null) throw Error("Missing literal range");
      const data = JSON.parse(source.slice(start, end));
      const names = keys ?? retain?.keys;
      if (
        names !== undefined &&
        (!Array.isArray(names) ||
          !names.every((k) => typeof k === "string" && Object.hasOwn(data, k)))
      )
        throw Error("Unknown data key in " + binding);
      if (retain && (!Array.isArray(retain.keys) || !retain.field))
        throw Error("Invalid retained field");
      for (const name of Object.keys(data)) {
        if (keys && !keys.includes(name)) delete data[name];
        if (retain && !retain.keys.includes(name)) delete data[name][retain.field];
        if (items) {
          const list = data[name][items.field];
          if (!Array.isArray(list) || !items.by || typeof items.value !== "string")
            throw Error("Invalid data list");
          const matching = list.filter((row) => row[items.by] === items.value);
          if (matching.length) data[name][items.field] = matching;
          else delete data[name];
        }
      }
      if (!Object.keys(data).length) throw Error("Empty data selection " + binding);
      return source.slice(0, start) + JSON.stringify(data) + source.slice(end);
    }
  }
  throw Error("Expected exported JSON object " + binding);
}
