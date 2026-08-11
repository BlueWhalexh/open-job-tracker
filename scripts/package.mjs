import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import postject from "postject";

const execFileAsync = promisify(execFile);
const { inject } = postject;

const root = process.cwd();
const release = path.join(root, "dist");
const extension = path.join(release, "open-job-tracker-extension");
const cli = path.join(release, "jobtracker-cli-win-x64");
await mkdir(release, { recursive: true });
await rm(path.join(release, "open-job-tracker-extension.zip"), { force: true });
await rm(path.join(release, "jobtracker-cli-win-x64.zip"), { force: true });
await rm(path.join(release, "JobTracker-Setup.exe"), { force: true });
await rm(path.join(release, "SHA256SUMS.txt"), { force: true });
await rm(extension, { recursive: true, force: true });
await rm(cli, { recursive: true, force: true });

await cp(path.join(root, "apps", "extension", "dist"), extension, { recursive: true });

await mkdir(cli, { recursive: true });
await cp(path.join(root, "apps", "sync-server", "dist", "cli.js"), path.join(cli, "cli.js"));
const nativeBundle = path.join(root, "apps", "sync-server", "dist", "native-host.cjs");
const seaBlob = path.join(root, "apps", "sync-server", "dist", "native-host.blob");
const seaConfig = path.join(root, "apps", "sync-server", "dist", "sea-config.json");
const nativeExe = path.join(cli, "jobtracker-native-host.exe");
await writeFile(seaConfig, JSON.stringify({ main: nativeBundle, output: seaBlob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false, execArgv: ["--no-warnings=ExperimentalWarning"] }));
await execFileAsync(process.execPath, ["--experimental-sea-config", seaConfig], { windowsHide: true });
await cp(process.execPath, nativeExe);
await inject(nativeExe, "NODE_SEA_BLOB", await import("node:fs/promises").then(({ readFile }) => readFile(seaBlob)), {
  sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"
});
await cp(process.execPath, path.join(cli, "node.exe"));
await cp(path.join(root, "apps", "sync-server", "node_modules", "@larksuite", "cli"), path.join(cli, "lark-cli"), { recursive: true, dereference: true });
await cp(path.join(root, "apps", "sync-server", "dist", "public"), path.join(cli, "public"), { recursive: true });
await cp(path.join(root, "packaging", "jobtracker.cmd"), path.join(cli, "jobtracker.cmd"));
await cp(path.join(root, "packaging", "启动 JobTracker.cmd"), path.join(cli, "启动 JobTracker.cmd"));
await cp(path.join(root, "packaging", "安装并自动启动 JobTracker.cmd"), path.join(cli, "安装并自动启动 JobTracker.cmd"));
await cp(path.join(root, "packaging", "取消自动启动 JobTracker.cmd"), path.join(cli, "取消自动启动 JobTracker.cmd"));
await cp(path.join(root, "packaging", "install-autostart.ps1"), path.join(cli, "install-autostart.ps1"));
await cp(path.join(root, "packaging", "uninstall-autostart.ps1"), path.join(cli, "uninstall-autostart.ps1"));
await cp(path.join(root, "packaging", "CLI-README.txt"), path.join(cli, "README.txt"));
await cp(path.join(root, "packaging", "install-native-host.ps1"), path.join(cli, "install-native-host.ps1"));
await cp(path.join(root, "packaging", "uninstall-native-host.ps1"), path.join(cli, "uninstall-native-host.ps1"));
await cp(path.join(root, "packaging", "安装 JobTracker.cmd"), path.join(cli, "安装 JobTracker.cmd"));
await cp(path.join(root, "packaging", "卸载 JobTracker.cmd"), path.join(cli, "卸载 JobTracker.cmd"));
await cp(extension, path.join(cli, "extension"), { recursive: true });

const setupTar = path.join(root, "apps", "sync-server", "dist", "jobtracker-setup.tar");
const setupBlob = path.join(root, "apps", "sync-server", "dist", "setup-installer.blob");
const setupConfig = path.join(root, "apps", "sync-server", "dist", "setup-sea-config.json");
const setupExe = path.join(release, "JobTracker-Setup.exe");
await execFileAsync("tar.exe", ["-cf", setupTar, "-C", release, "jobtracker-cli-win-x64"], { windowsHide: true });
await writeFile(setupConfig, JSON.stringify({
  main: path.join(root, "packaging", "setup-installer.cjs"),
  output: setupBlob,
  disableExperimentalSEAWarning: true,
  useSnapshot: false,
  useCodeCache: false,
  execArgv: ["--no-warnings=ExperimentalWarning"]
}));
await execFileAsync(process.execPath, ["--experimental-sea-config", setupConfig], { windowsHide: true });
await cp(process.execPath, setupExe);
await inject(setupExe, "NODE_SEA_BLOB", await readFile(setupBlob), {
  sentinelFuse: "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"
});
const payload = await readFile(setupTar);
const footer = Buffer.alloc(16);
footer.write("OJTSETUP", 0, "ascii");
footer.writeBigUInt64LE(BigInt(payload.length), 8);
await appendFile(setupExe, payload);
await appendFile(setupExe, footer);
const setupHash = createHash("sha256").update(await readFile(setupExe)).digest("hex");
await writeFile(path.join(release, "SHA256SUMS.txt"), `${setupHash}  JobTracker-Setup.exe\n`);
await rm(seaBlob, { force: true });
await rm(seaConfig, { force: true });
await rm(setupTar, { force: true });
await rm(setupBlob, { force: true });
await rm(setupConfig, { force: true });

console.log("Release folders (replaced on every package run):");
console.log("  dist/open-job-tracker-extension/");
console.log("  dist/jobtracker-cli-win-x64/");
console.log("  Native Host: jobtracker-native-host.exe (Chrome/Edge on-demand)");
console.log("  One-file installer: dist/JobTracker-Setup.exe");
