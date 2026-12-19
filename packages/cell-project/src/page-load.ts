/** Static hints only. Summing all mounts is not a page's network or timing measurement. */
interface Mount {
  id: string;
  bytes: number;
  implementation?: string | undefined;
}

// A triage threshold, independent of the project and host limits.
const reviewBytes = 32 * 1024;

export function analyzePageLoad(mounts: readonly Mount[]) {
  const groups = new Map<string, string[]>();
  const large: { id: string; bytes: number }[] = [];
  let inlineBytes = 0;
  for (const { id, bytes, implementation } of mounts) {
    inlineBytes += bytes;
    if (bytes >= reviewBytes) large.push({ id, bytes });
    if (implementation) {
      const group = groups.get(implementation) ?? [];
      group.push(id);
      groups.set(implementation, group);
    }
  }
  large.sort((a, b) => b.bytes - a.bytes);
  const repeated = [...groups.values()].filter(ids => ids.length > 1);
  return { mounts: mounts.length, inlineBytes, reviewBytes, large, repeated };
}

export function formatPageLoad(info: ReturnType<typeof analyzePageLoad>) {
  const lines = [`Page load • ${info.inlineBytes} inline bytes across ${info.mounts} compiled Cells (UTF-8)`];
  for (const { id, bytes } of info.large.slice(0, 8)) lines.push(`  Large Cell ${id} (${bytes} bytes)`);
  for (const ids of info.repeated.slice(0, 8)) lines.push(`  Repeated implementation in ${ids.join(", ")}`);
  if (info.large.length || info.repeated.length)
    lines.push("  Check first-data latency before precompiling. See using-forguncy-react/references/page-load-performance.md and --json for all findings.");
  return lines.join("\n");
}
