// One file per program, with our own TypeScript packages (@wpt/*) inside it.
// Plain "tsc" was not enough: Node cannot load the TypeScript sources of the
// workspace packages, so "pnpm start" failed.
import { readFileSync, rmSync } from "node:fs";
import { build } from "esbuild";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const root = new URL("..", import.meta.url).pathname;
rmSync(`${root}/dist`, { recursive: true, force: true });
await build({
  absWorkingDir: root,
  entryPoints: { index: "src/index.ts", "create-admin": "src/db/create-dashboard-admin.ts" },
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  sourcemap: true,
  // Everything from npm stays outside, except what only our own packages use.
  external: Object.keys(pkg.dependencies).filter((d) => !d.startsWith("@wpt/")).flatMap((d) => [d, `${d}/*`]),
  logLevel: "info",
});
