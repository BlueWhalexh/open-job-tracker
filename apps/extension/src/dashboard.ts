import { APPLICATION_STATUSES, type JobApplication } from "@jobtracker/core";
import type { ExtensionMessage } from "./messages";

const state: { records: JobApplication[]; view: "table" | "board" } = { records: [], view: "table" };
const statusFilter = document.querySelector<HTMLSelectElement>("#status-filter")!;
const channelFilter = document.querySelector<HTMLSelectElement>("#channel-filter")!;
const syncFilter = document.querySelector<HTMLSelectElement>("#sync-filter")!;
const search = document.querySelector<HTMLInputElement>("#search")!;
const body = document.querySelector<HTMLTableSectionElement>("#records-body")!;
const board = document.querySelector<HTMLElement>("#board-view")!;
const dialog = document.querySelector<HTMLDialogElement>("#edit-dialog")!;
const editForm = document.querySelector<HTMLFormElement>("#edit-form")!;
const editStatus = document.querySelector<HTMLSelectElement>("#edit-status")!;

for (const status of APPLICATION_STATUSES) {
  statusFilter.add(new Option(status, status));
  editStatus.add(new Option(status, status));
}
document.querySelector("#today")!.textContent = new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" }).format(new Date());

for (const element of [search, statusFilter, channelFilter, syncFilter]) element.addEventListener("input", render);
document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((button) => button.addEventListener("click", () => {
  state.view = button.dataset.view as "table" | "board";
  document.querySelectorAll("[data-view]").forEach((item) => item.classList.toggle("active", item === button));
  document.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
  render();
}));
document.querySelector("#sync-all")!.addEventListener("click", () => void syncAll());
document.querySelector("#open-base")!.addEventListener("click", async () => {
  try {
    const result = await send<{ opened: boolean }>({ type: "open-feishu-base" });
    if (!result.opened) toast("尚未连接多维表格，已为你打开设置页", "error");
  } catch (error) { toast(`无法打开飞书表格：${errorMessage(error)}`, "error"); }
});
document.querySelector("#show-sync-issues")!.addEventListener("click", () => { syncFilter.value = "actionable"; render(); });
document.querySelector("#clear-filters")!.addEventListener("click", clearFilters);
document.querySelector("#clear-filter-empty")!.addEventListener("click", clearFilters);
document.querySelector("#open-setup")!.addEventListener("click", async () => {
  try { await send({ type: "open-setup" }); }
  catch (error) { toast(`无法打开飞书配置中心：${errorMessage(error)}`); }
});
document.querySelector("#export-json")!.addEventListener("click", () => download("jobtracker-backup.json", JSON.stringify(state.records, null, 2), "application/json"));
document.querySelector("#export-csv")!.addEventListener("click", () => download("jobtracker.csv", toCsv(state.records), "text/csv;charset=utf-8"));
document.querySelector<HTMLInputElement>("#import-json")!.addEventListener("change", (event) => void importJson(event));
document.querySelector("#save-edit")!.addEventListener("click", (event) => { event.preventDefault(); void saveEdit(); });
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes["openJobTracker.records.v1"]) void load();
});

await load();

async function load(): Promise<void> {
  try {
    const response = await send<{ ok: boolean; records: JobApplication[] }>({ type: "get-records" });
    state.records = response.records || [];
    populateChannels();
    render();
  } catch (error) {
    toast(`读取记录失败：${errorMessage(error)}`);
  }
}

function filtered(): JobApplication[] {
  const query = search.value.trim().toLocaleLowerCase("zh-CN");
  return state.records.filter((record) => {
    const haystack = [record.company, record.role, record.city, record.channel, record.tags.join(" ")].join(" ").toLocaleLowerCase("zh-CN");
    return (!query || haystack.includes(query))
      && (!statusFilter.value || record.status === statusFilter.value)
      && (!channelFilter.value || record.channel === channelFilter.value)
      && (!syncFilter.value || (syncFilter.value === "actionable"
        ? ["local", "pending", "syncing", "failed"].includes(record.sync.status)
        : record.sync.status === syncFilter.value));
  });
}

function render(): void {
  const records = filtered();
  document.querySelector("#empty")!.classList.toggle("hidden", state.records.length > 0);
  document.querySelector("#filtered-empty")!.classList.toggle("hidden", state.records.length === 0 || records.length > 0);
  document.querySelector("#table-view")!.classList.toggle("hidden", state.view !== "table" || records.length === 0);
  board.classList.toggle("hidden", state.view !== "board" || records.length === 0);
  document.querySelector("#result-count")!.textContent = `显示 ${records.length} / 共 ${state.records.length} 条`;
  document.querySelector("#clear-filters")!.classList.toggle("hidden", !hasFilters());
  renderStats();
  renderSyncSummary();
  renderTable(records);
  renderBoard(records);
}

function renderSyncSummary(): void {
  const pending = state.records.filter((record) => ["local", "pending", "syncing"].includes(record.sync.status)).length;
  const failed = state.records.filter((record) => record.sync.status === "failed").length;
  const synced = state.records.filter((record) => record.sync.status === "synced").length;
  const summary = document.querySelector("#sync-summary")!;
  summary.querySelector("strong")!.textContent = pending || failed ? `待同步 ${pending} · 失败 ${failed} · 已同步 ${synced}` : `本地与飞书同步副本已对齐 · ${synced} 条`;
  const syncButton = document.querySelector<HTMLButtonElement>("#sync-all")!;
  syncButton.textContent = pending || failed ? `同步 ${pending + failed} 条` : "同步待处理记录";
  syncButton.disabled = pending + failed === 0;
}

function renderStats(): void {
  const interview = new Set(["测评/笔试", "一面", "二面", "三面/终面", "HR 面"]);
  const values = [
    ["全部记录", state.records.length],
    ["进行中", state.records.filter((r) => !["Offer", "已拒绝", "已放弃"].includes(r.status)).length],
    ["面试阶段", state.records.filter((r) => interview.has(r.status)).length],
    ["Offer", state.records.filter((r) => r.status === "Offer").length]
  ];
  const stats = document.querySelector("#stats")!;
  stats.replaceChildren(...values.map(([label, value]) => element("div", "stat", [element("small", "", String(label)), element("strong", "", String(value))])));
}

function renderTable(records: JobApplication[]): void {
  body.replaceChildren(...records.map((record) => {
    const status = document.createElement("select");
    status.className = "status-select";
    for (const option of APPLICATION_STATUSES) status.add(new Option(option, option, false, option === record.status));
    status.addEventListener("change", async () => {
      const previous = record.status;
      status.disabled = true;
      try {
        await send({ type: "update-record", id: record.id, changes: { status: status.value as JobApplication["status"] } });
        toast(`状态已更新为「${status.value}」，已加入同步队列`);
        await load();
      } catch (error) {
        status.value = previous;
        toast(`状态未保存：${errorMessage(error)}`);
      } finally { status.disabled = false; }
    });
    const actions = element("td", "row-actions");
    const edit = element("button", "", "编辑"); edit.addEventListener("click", () => openEdit(record));
    if (["failed", "pending", "local"].includes(record.sync.status)) {
      const retry = element("button", "", "重新同步"); retry.addEventListener("click", () => void retryRecord(record.id));
      actions.append(retry);
    }
    const remove = element("button", "", "删除"); remove.addEventListener("click", async () => {
      const remoteHint = record.sync.remoteRecordId ? "只会删除本地记录，飞书表格中的同步副本不会删除。" : "";
      if (!confirm(`${remoteHint}\n继续删除「${record.company} · ${record.role}」？`)) return;
      try { await send({ type: "delete-record", id: record.id }); await load(); toast("本地记录已删除"); }
      catch (error) { toast(`删除失败：${errorMessage(error)}`, "error"); }
    });
    actions.prepend(edit); actions.append(remove);
    const job = element("td", "job-cell", [element("strong", "", record.company), element("small", "", [record.role, record.city].filter(Boolean).join(" · "))]);
    const source = element("a", "", "打开职位原页 ↗"); source.href = record.jobUrl; source.target = "_blank"; source.rel = "noopener"; job.append(source);
    const syncStack = element("div", "sync-stack", [element("span", `sync-badge ${record.sync.status}`, syncLabel(record))]);
    if (record.sync.lastError) syncStack.append(element("small", "sync-detail", sanitizeError(record.sync.lastError)));
    const row = document.createElement("tr");
    row.append(
      job,
      cell(status),
      element("td", "", record.appliedAt || "—"),
      element("td", "", record.channel || "—"),
      element("td", "", syncStack),
      actions
    );
    return row;
  }));
}

function renderBoard(records: JobApplication[]): void {
  const visibleStatuses = APPLICATION_STATUSES.filter((status) => records.some((record) => record.status === status));
  board.replaceChildren(...visibleStatuses.map((status) => {
    const items = records.filter((record) => record.status === status);
    const column = element("section", "board-column", element("div", "board-heading", [element("strong", "", status), element("span", "", String(items.length))]));
    for (const record of items) {
      const card = element("button", "board-card", [element("strong", "", record.company), element("small", "", record.role), element("small", "", `${record.status} · ${record.appliedAt || "未设置日期"}`)]);
      card.type = "button";
      card.addEventListener("click", () => openEdit(record));
      column.append(card);
    }
    return column;
  }));
}

function openEdit(record: JobApplication): void {
  const values: Record<string, string> = {
    id: record.id, company: record.company, role: record.role, city: record.city || "",
    recruitmentType: record.recruitmentType || "", channel: record.channel || "", status: record.status,
    appliedAt: record.appliedAt || "", statusUpdatedAt: record.statusUpdatedAt, jobUrl: record.jobUrl,
    salary: record.salary || "", tags: record.tags.join(", "), notes: record.notes || ""
  };
  for (const [name, value] of Object.entries(values)) (editForm.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement).value = value;
  dialog.showModal();
}

async function saveEdit(): Promise<void> {
  if (!editForm.reportValidity()) return;
  const data = new FormData(editForm);
  const button = document.querySelector<HTMLButtonElement>("#save-edit")!;
  button.disabled = true; button.textContent = "保存中…";
  try { await send({
    type: "update-record",
    id: String(data.get("id")),
    changes: {
      company: String(data.get("company")), role: String(data.get("role")), city: String(data.get("city")) || undefined,
      recruitmentType: (String(data.get("recruitmentType")) || undefined) as JobApplication["recruitmentType"],
      channel: String(data.get("channel")) || undefined, status: String(data.get("status")) as JobApplication["status"],
      appliedAt: String(data.get("appliedAt")) || undefined, statusUpdatedAt: String(data.get("statusUpdatedAt")),
      jobUrl: String(data.get("jobUrl")), salary: String(data.get("salary")) || undefined,
      tags: String(data.get("tags")).split(/[,，]/).map((tag) => tag.trim()).filter(Boolean), notes: String(data.get("notes")) || undefined
    }
  });
    dialog.close();
    await load();
    toast("记录已更新并加入同步队列");
  } catch (error) { toast(`保存失败：${errorMessage(error)}`, "error"); }
  finally { button.disabled = false; button.textContent = "保存更改"; }
}

async function importJson(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    const records = JSON.parse(await file.text()) as JobApplication[];
    let imported = 0;
    for (const record of records) {
      const result = await send<{ duplicate?: unknown }>({ type: "save-record", input: record, sync: false });
      if (!result.duplicate) imported += 1;
    }
    await load(); toast(`已导入 ${imported} 条，重复记录已跳过`);
  } catch (error) { toast(`导入失败：${error instanceof Error ? error.message : String(error)}`); }
  input.value = "";
}

function populateChannels(): void {
  const previous = channelFilter.value;
  const values = [...new Set(state.records.map((record) => record.channel).filter(Boolean))] as string[];
  channelFilter.replaceChildren(new Option("全部渠道", ""), ...values.map((value) => new Option(value, value)));
  channelFilter.value = previous;
}

function syncLabel(record: JobApplication): string {
  return ({ local: "仅本地", pending: "待同步", syncing: "同步中", synced: "已同步", failed: "同步失败" })[record.sync.status];
}

function toCsv(records: JobApplication[]): string {
  const rows = [["公司", "职位", "城市", "招聘类型", "渠道", "职位链接", "状态", "投递日期", "状态更新时间", "薪资", "备注", "标签"]];
  for (const record of records) rows.push([record.company, record.role, record.city || "", record.recruitmentType || "", record.channel || "", record.jobUrl, record.status, record.appliedAt || "", record.statusUpdatedAt, record.salary || "", record.notes || "", record.tags.join(";")]);
  return `\ufeff${rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\r\n")}`;
}

function download(name: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
}

let toastTimer: number | undefined;
function toast(message: string, state: "success" | "error" = "success"): void {
  const node = document.querySelector("#toast")!;
  node.textContent = message;
  node.className = `show ${state}`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => node.classList.remove("show"), state === "error" ? 8000 : 3600);
}
async function syncAll(): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>("#sync-all")!;
  const label = button.textContent || "同步"; button.disabled = true; button.textContent = "同步中…";
  try { await send({ type: "sync-now" }); await load(); toast("已处理待同步记录"); }
  catch (error) { await load(); toast(`同步失败：${errorMessage(error)}。记录仍保存在本机，请在“设置与连接”中修复后重试。`, "error"); }
  finally { button.disabled = false; if (button.textContent === "同步中…") button.textContent = label; }
}
async function retryRecord(id: string): Promise<void> { try { await send({ type: "sync-now", id }); await load(); toast("重新同步成功，飞书记录已更新"); } catch (error) { await load(); toast(`重新同步失败：${errorMessage(error)}。本地记录没有丢失，请先检查“设置与连接”。`, "error"); } }
function hasFilters(): boolean { return Boolean(search.value.trim() || statusFilter.value || channelFilter.value || syncFilter.value); }
function clearFilters(): void { search.value = ""; statusFilter.value = ""; channelFilter.value = ""; syncFilter.value = ""; render(); search.focus(); }
function sanitizeError(value: string): string { return value.replace(/(token|secret|authorization)\s*[:=]\s*\S+/gi, "$1=[已隐藏]").slice(0, 90); }
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function send<T = Record<string, unknown>>(message: ExtensionMessage): Promise<T> { return new Promise((resolve, reject) => chrome.runtime.sendMessage(message, (response) => { const runtimeError = chrome.runtime.lastError; if (runtimeError) return reject(new Error(runtimeError.message)); if (!response?.ok) return reject(new Error(response?.error || "扩展操作失败")); resolve(response as T); })); }
function cell(child: Node): HTMLTableCellElement { const node = document.createElement("td"); node.append(child); return node; }
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", content?: string | Node | Node[]): HTMLElementTagNameMap[K] { const node = document.createElement(tag); node.className = className; if (typeof content === "string") node.textContent = content; else if (Array.isArray(content)) node.append(...content); else if (content) node.append(content); return node; }
