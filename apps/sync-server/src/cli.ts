import { spawn } from "node:child_process";
import { FeishuAdapter } from "@jobtracker/feishu-adapter";
import { configPath, dataDirectory, loadConfig, maskedConfig } from "./config";
import { databasePath, saveConfig } from "./config";
import { SyncQueue } from "./queue";
import { SyncWorker } from "./worker";
import { publicLarkStatus, startServer } from "./server";
import { LarkCliAdapter, larkCliStatus } from "./lark-cli";

const [command = "help", ...args] = process.argv.slice(2);

switch (command) {
  case "start":
    await runServer(false);
    break;
  case "setup":
  case "init":
    await runServer(true);
    break;
  case "doctor":
    await doctor();
    break;
  case "config":
    await configCommand(args);
    break;
  case "sync":
    await syncNow();
    break;
  case "logs":
    showLogs();
    break;
  case "help":
  default:
    help();
}

async function runServer(openSetup: boolean): Promise<void> {
  const running = await startServer();
  const config = await loadConfig();
  console.log(`Open Job Tracker 服务已启动：${running.address}`);
  console.log(`数据目录：${dataDirectory()}`);
  console.log(`扩展配对码：${config.pairingCode}`);
  if (openSetup) {
    const url = `${running.address}/setup?token=${encodeURIComponent(config.setupToken)}`;
    console.log(`配置中心：${url}`);
    openBrowser(url);
  }
  const shutdown = async () => {
    await running.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

async function doctor(): Promise<void> {
  const config = await loadConfig();
  console.log(JSON.stringify(maskedConfig(config), null, 2));
  if (!config.feishu && !config.larkCli) {
    console.error("诊断失败：尚未配置飞书。请运行 jobtracker setup。");
    process.exitCode = 1;
    return;
  }
  try {
    const result = config.larkCli
      ? await new LarkCliAdapter(config.larkCli).healthCheck()
      : await new FeishuAdapter(config.feishu!).healthCheck();
    console.log(`飞书连接正常，读取到 ${result.fieldNames.length} 个字段。`);
    if (config.larkCli) console.log(JSON.stringify(publicLarkStatus(await larkCliStatus()), null, 2));
  } catch (error) {
    console.error(`飞书诊断失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

async function configCommand(args: string[]): Promise<void> {
  if (args[0] === "get") {
    console.log(JSON.stringify(maskedConfig(await loadConfig()), null, 2));
    console.log(`配置文件：${configPath()}`);
    return;
  }
  if (args[0] === "set" && args[1] && args[2]) {
    const config = await loadConfig();
    const value = Number(args[2]);
    if (args[1] === "port" && Number.isInteger(value) && value > 0 && value < 65536) config.port = value;
    else if (args[1] === "retry.maxAttempts" && Number.isInteger(value) && value > 0 && value <= 20) config.retry.maxAttempts = value;
    else if (args[1] === "retry.baseDelayMs" && Number.isFinite(value) && value >= 100) config.retry.baseDelayMs = value;
    else {
      console.error("仅支持设置 port、retry.maxAttempts、retry.baseDelayMs；敏感配置请使用 setup 页面。");
      process.exitCode = 1;
      return;
    }
    await saveConfig(config);
    console.log("配置已更新。");
    return;
  }
  {
    console.error("用法：jobtracker config get | config set <key> <value>");
    process.exitCode = 1;
    return;
  }
}

async function syncNow(): Promise<void> {
  const queue = new SyncQueue(databasePath());
  const retried = queue.retryAll();
  const worker = new SyncWorker(queue);
  let processed = 0;
  while (await worker.tick()) processed += 1;
  console.log(`同步处理完成：处理 ${processed} 条，重新启用 ${retried} 条失败任务。`);
  queue.close();
}

function showLogs(): void {
  const queue = new SyncQueue(databasePath());
  const rows = queue.recent(30).map((row) => ({
    taskId: row.taskId,
    status: row.status,
    version: row.acceptedVersion,
    remoteRecordId: row.remoteRecordId,
    error: row.lastError,
    updatedAt: row.updatedAt
  }));
  console.log(JSON.stringify(rows, null, 2));
  queue.close();
}

function openBrowser(url: string): void {
  if (process.env.JOBTRACKER_NO_OPEN === "1") return;
  const child = process.platform === "win32"
    ? spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true })
    : process.platform === "darwin"
      ? spawn("open", [url], { detached: true, stdio: "ignore" })
      : spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
  child.unref();
}

function help(): void {
  console.log(`Open Job Tracker CLI

用法：jobtracker <command>

  setup    启动服务并打开本地配置中心
  start    启动本地同步服务
  doctor   检查本地配置与飞书权限
  config get | config set <key> <value>
  sync     立即重试并处理服务端同步队列
  logs     查看最近 30 条脱敏同步结果
  help     显示帮助
`);
}
