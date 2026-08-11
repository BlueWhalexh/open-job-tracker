import {
  createJobApplication,
  findDuplicate,
  updateJobApplication,
  type JobApplication,
  type JobApplicationInput
} from "@jobtracker/core";
import { SYNC_PROTOCOL_VERSION, type NativeConnectResult, type SyncTaskRequest, type SyncTaskResult } from "@jobtracker/sync-contract";
import type { ExtensionMessage } from "./messages";
import { nativeCall } from "./native-client";
import {
  clearDraft,
  getDraft,
  getOutbox,
  getRecords,
  getSettings,
  setDraft,
  setOutbox,
  setRecords
} from "./storage";

let draftQueue: Promise<unknown> = Promise.resolve();

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("sync-outbox", { periodInMinutes: 1 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sync-outbox") void processOutbox();
});

chrome.runtime.onStartup.addListener(() => void processOutbox());

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  void handleMessage(message).then(
    (result) => sendResponse({ ok: true, ...result }),
    (error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
  );
  return true;
});

async function handleMessage(message: ExtensionMessage): Promise<Record<string, unknown>> {
  switch (message.type) {
    case "save-record":
      return saveRecord(message.input, message.sync, message.replaceId, message.allowDuplicate);
    case "update-record":
      return updateRecord(message.id, message.changes);
    case "delete-record":
      return deleteRecord(message.id);
    case "get-records":
      return { records: await getRecords(), outbox: await getOutbox() };
    case "save-draft":
      await runDraftOperation(() => setDraft(message.draft));
      return {};
    case "get-draft":
      return { draft: await runDraftOperation(() => getDraft(message.sourceUrl)) };
    case "clear-draft":
      await runDraftOperation(() => clearDraft(message.sourceUrl));
      return {};
    case "sync-now":
      await queueRecords(message.id);
      await processOutbox(true);
      return { records: await getRecords() };
    case "check-service": {
      return nativeCall<Record<string, unknown>, "health">("health");
    }
    case "connect-feishu": {
      const result = await nativeCall<NativeConnectResult, "connect">("connect", {}, 45_000, 10_000);
      return { ...result };
    }
    case "get-connect-feishu-status": {
      return nativeCall<Record<string, unknown>, "connect-status">("connect-status", {}, 45_000, 10_000);
    }
    case "create-default-feishu-base": {
      return nativeCall<Record<string, unknown>, "create-default-base">("create-default-base", {}, 120_000, 10_000);
    }
    case "configure-feishu-base": {
      return nativeCall<Record<string, unknown>, "configure-base">("configure-base", { baseUrl: message.baseUrl }, 120_000);
    }
    case "open-feishu-base": {
      const status = await nativeCall<{ configured: boolean; baseUrl?: string }, "health">("health");
      if (!status.configured || !status.baseUrl) {
        await chrome.runtime.openOptionsPage();
        return { opened: false };
      }
      const baseUrl = new URL(status.baseUrl);
      const trustedHost = baseUrl.hostname === "feishu.cn"
        || baseUrl.hostname.endsWith(".feishu.cn")
        || baseUrl.hostname === "larksuite.com"
        || baseUrl.hostname.endsWith(".larksuite.com");
      if (baseUrl.protocol !== "https:" || !trustedHost) throw new Error("已连接的多维表格地址不是受信任的飞书链接，请重新连接");
      await chrome.tabs.create({ url: baseUrl.toString() });
      return { opened: true };
    }
    case "open-dashboard":
      await chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
      return {};
    case "open-settings":
      await chrome.runtime.openOptionsPage();
      return {};
    case "open-startup-help":
      await chrome.runtime.openOptionsPage();
      return {};
    case "open-setup": {
      await chrome.runtime.openOptionsPage();
      return {};
    }
    default:
      return {};
  }
}

async function saveRecord(input: JobApplicationInput, sync: boolean, replaceId?: string, allowDuplicate = false) {
  const records = await getRecords();
  let record: JobApplication;
  if (replaceId) {
    const existing = records.find((item) => item.id === replaceId);
    if (!existing) throw new Error("要更新的记录不存在");
    record = updateJobApplication(existing, input as Partial<JobApplication>);
    await setRecords(records.map((item) => item.id === replaceId ? record : item));
  } else {
    record = createJobApplication(input);
    const duplicate = findDuplicate(records, record);
    if (duplicate && !allowDuplicate) return { duplicate, candidate: record };
    await setRecords([record, ...records]);
  }
  if (sync) {
    await enqueue(record);
    try {
      await processOutbox(true);
      const syncedRecord = (await getRecords()).find((item) => item.id === record.id) || record;
      return { record: syncedRecord, sync: { status: syncedRecord.sync.status === "synced" ? "synced" : "pending" } };
    } catch (error) {
      const pendingRecord = (await getRecords()).find((item) => item.id === record.id) || record;
      return {
        record: pendingRecord,
        sync: { status: "pending", error: error instanceof Error ? error.message : String(error) }
      };
    }
  } else {
    await patchRecord(record.id, { sync: { ...record.sync, status: "local" } });
  }
  return { record };
}

async function updateRecord(id: string, changes: Partial<JobApplication>) {
  const records = await getRecords();
  const current = records.find((record) => record.id === id);
  if (!current) throw new Error("记录不存在");
  const record = updateJobApplication(current, changes);
  await setRecords(records.map((item) => item.id === id ? record : item));
  await enqueue(record);
  void processOutbox();
  return { record };
}

async function deleteRecord(id: string) {
  await setRecords((await getRecords()).filter((record) => record.id !== id));
  await setOutbox((await getOutbox()).filter((task) => task.record.id !== id));
  return {};
}

async function queueRecords(id?: string): Promise<void> {
  const records = await getRecords();
  for (const record of records.filter((item) => !id || item.id === id)) {
    if (record.sync.status !== "synced" || id) await enqueue(record);
  }
}

async function enqueue(record: JobApplication): Promise<void> {
  const tasks = await getOutbox();
  const taskId = record.sync.taskId || record.id;
  const task: SyncTaskRequest = { protocolVersion: SYNC_PROTOCOL_VERSION, taskId, record };
  await setOutbox([task, ...tasks.filter((item) => item.taskId !== taskId)]);
  await patchRecord(record.id, { sync: { ...record.sync, status: "pending", taskId } });
}

async function processOutbox(force = false): Promise<void> {
  const settings = await getSettings();
  if (!settings.autoSync && !force) return;
  const tasks = await getOutbox();
  let failure: Error | undefined;
  for (const task of tasks) {
    try {
      const accepted = await nativeCall<SyncTaskResult, "sync-task">("sync-task", { task }, 45_000);
      await patchRecord(task.record.id, {
        sync: {
          ...task.record.sync,
          taskId: task.taskId,
          status: accepted.status === "synced" ? "synced" : accepted.status === "failed" ? "failed" : "syncing",
          remoteRecordId: accepted.remoteRecordId || task.record.sync.remoteRecordId,
          lastError: accepted.lastError
        }
      });
      if (accepted.status === "synced") await removeTask(task.taskId);
      else if (force) throw new Error(accepted.lastError || "飞书同步失败");
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      await patchRecord(task.record.id, {
        sync: { ...task.record.sync, status: force ? "failed" : "pending", lastError: failure.message }
      });
      break;
    }
  }
  if (force && failure) throw failure;
}

function runDraftOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = draftQueue.then(operation, operation);
  draftQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function patchRecord(id: string, changes: Partial<JobApplication>): Promise<void> {
  const records = await getRecords();
  const index = records.findIndex((record) => record.id === id);
  if (index === -1) return;
  records[index] = { ...records[index]!, ...changes } as JobApplication;
  await setRecords(records);
}

async function removeTask(taskId: string): Promise<void> {
  await setOutbox((await getOutbox()).filter((task) => task.taskId !== taskId));
}
