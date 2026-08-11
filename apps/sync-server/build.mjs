import { build } from "esbuild";
import { cp, mkdir } from "node:fs/promises";

await build({
  entryPoints: ["src/cli.ts"],
  outfile: "dist/cli.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  banner: { js: "#!/usr/bin/env node" },
  external: ["node:sqlite"]
});
await build({
  entryPoints: ["src/native-host.ts"],
  outfile: "dist/native-host.cjs",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["node:sqlite"]
});
await mkdir("dist/public", { recursive: true });
await cp("src/public", "dist/public", { recursive: true, force: true });
