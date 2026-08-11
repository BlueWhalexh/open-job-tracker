const { execFile, spawn } = require("node:child_process");
const { createReadStream, createWriteStream } = require("node:fs");
const { mkdtemp, mkdir, open, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

void (async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "open-job-tracker-setup-"));
  const archive = path.join(temporary, "payload.tar");
  const extracted = path.join(temporary, "payload");
  try {
    console.log("正在准备 Open Job Tracker 安装文件…");
    await mkdir(extracted, { recursive: true });
    const executable = await open(process.execPath, "r");
    const { size } = await executable.stat();
    const footer = Buffer.alloc(16);
    await executable.read(footer, 0, footer.length, size - footer.length);
    await executable.close();
    if (footer.subarray(0, 8).toString("ascii") !== "OJTSETUP") throw new Error("安装载荷不存在或文件已损坏");
    const payloadSize = Number(footer.readBigUInt64LE(8));
    const payloadStart = size - footer.length - payloadSize;
    if (!Number.isSafeInteger(payloadSize) || payloadSize <= 0 || payloadStart <= 0) throw new Error("安装载荷长度无效");
    await pipeline(createReadStream(process.execPath, { start: payloadStart, end: size - footer.length - 1 }), createWriteStream(archive));
    await execFileAsync("tar.exe", ["-xf", archive, "-C", extracted], { windowsHide: true });
    const installer = path.join(extracted, "jobtracker-cli-win-x64", "安装 JobTracker.cmd");
    const child = spawn("cmd.exe", ["/d", "/c", installer], { stdio: "inherit", windowsHide: false });
    const exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code ?? 1));
    });
    if (exitCode !== 0) throw new Error(`安装脚本退出，代码 ${exitCode}`);
    console.log("Open Job Tracker 安装完成。");
  } catch (error) {
    console.error(`安装失败。${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
  }
})();
