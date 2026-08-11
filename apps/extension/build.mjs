import { build, context } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";

const watch = process.argv.includes("--watch");
await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await cp("src/public", "dist", { recursive: true, force: true });

const moduleOptions = {
  entryPoints: {
    background: "src/background.ts",
    popup: "src/popup.ts",
    dashboard: "src/dashboard.ts",
    settings: "src/settings.ts"
  },
  outdir: "dist",
  bundle: true,
  format: "esm",
  target: "chrome120",
  sourcemap: true
};
const contentOptions = {
  entryPoints: ["src/content.ts"],
  outfile: "dist/content.js",
  bundle: true,
  format: "iife",
  target: "chrome120",
  sourcemap: true
};

if (watch) {
  const moduleContext = await context(moduleOptions);
  const contentContext = await context(contentOptions);
  await Promise.all([moduleContext.watch(), contentContext.watch()]);
  console.log("Extension build is watching for changes.");
} else {
  await Promise.all([build(moduleOptions), build(contentOptions)]);
}
