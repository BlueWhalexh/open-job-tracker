import { APPLICATION_STATUSES, type JobApplicationInput } from "@jobtracker/core";
import type { ParsedJobCandidate, ParsedJobPage } from "@jobtracker/parsers";
import type { CaptureResponse, ExtensionMessage } from "./messages";
import { clearPickedCapture, getPickedCapture, getSettings, type JobFormDraft } from "./storage";
import { withContentScriptRecovery } from "./content-script-recovery";

type NoticeState = "loading" | "success" | "error" | "neutral";
type SaveResponse = {
  record?: unknown;
  duplicate?: { id: string };
  sync?: { status: "synced" | "pending"; error?: string };
};
type DraftResponse = { draft?: JobFormDraft };
const UNRESOLVED_DRAFT_SOURCE = "jobtracker://unresolved-popup";

const form = document.querySelector<HTMLFormElement>("#job-form")!;
const captureState = document.querySelector<HTMLElement>("#capture-state")!;
const draftState = document.querySelector<HTMLElement>("#draft-state")!;
const saveState = document.querySelector<HTMLElement>("#save-state")!;
const candidatePanel = document.querySelector<HTMLElement>("#candidate-panel")!;
const candidateList = document.querySelector<HTMLElement>("#candidate-list")!;
const candidateCount = document.querySelector<HTMLElement>("#candidate-count")!;
const cityOptions = document.querySelector<HTMLElement>("#city-options")!;
const rereadButton = document.querySelector<HTMLButtonElement>("#reread")!;
const pickPageButton = document.querySelector<HTMLButtonElement>("#pick-page")!;
const localSaveButton = document.querySelector<HTMLButtonElement>("#local-save")!;
const syncSaveButton = document.querySelector<HTMLButtonElement>("#sync-save")!;
const saveButtons = [...document.querySelectorAll<HTMLButtonElement>(".save-button")];
const dirty = new Set<string>();

let parsed: ParsedJobPage | undefined;
let sourceUrl = new URLSearchParams(location.search).get("source") || "";
let saving = false;
let capturing = false;
let activeCapture: Promise<void> | undefined;
let initializationPromise: Promise<void> | undefined;
let captureSucceeded = false;
let draftRevision = 0;
let draftPendingForSource = false;
let saveFeedbackTimer: ReturnType<typeof setTimeout> | undefined;
let candidates: ParsedJobCandidate[] = [];
let selectedCandidateIds = new Set<string>();
let candidateValues = new Map<string, Record<string, string>>();
let activeCandidateId = "";
let restoredCandidateState: JobFormDraft["candidateState"];

const statusSelect = form.elements.namedItem("status") as HTMLSelectElement;
for (const status of APPLICATION_STATUSES) statusSelect.add(new Option(status, status));

setValue("status", "已投递");
setValue("statusUpdatedAt", today());
setValue("appliedAt", today());
if (sourceUrl) setValue("jobUrl", sourceUrl);

form.addEventListener("input", (event) => {
  const name = (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).name;
  if (name) dirty.add(name);
  snapshotActiveCandidate();
  void persistDraft();
});

document.querySelector("#dashboard")!.addEventListener("click", () => void openPage({ type: "open-dashboard" }, "工作台"));
document.querySelector("#settings")!.addEventListener("click", () => void openPage({ type: "open-settings" }, "设置"));
rereadButton.addEventListener("click", () => void runCapture(false));
pickPageButton.addEventListener("click", () => void startPagePicker());
document.querySelector("#local-save")!.addEventListener("click", () => void save(false));
form.addEventListener("submit", (event) => {
  event.preventDefault();
  void save(true);
});

initializationPromise = initializePopup().finally(() => { initializationPromise = undefined; });
await initializationPromise;

async function initializePopup(): Promise<void> {
  const settings = await getSettings();
  document.querySelector("#salary-field")?.classList.toggle("hidden", !settings.showSalary);
  if (settings.defaultRecruitmentType) setValue("recruitmentType", settings.defaultRecruitmentType);
  if (settings.defaultTags.length > 0) setValue("tags", settings.defaultTags.join(", "));
  await runCapture(true);
}

function runCapture(initial: boolean): Promise<void> {
  if (activeCapture) return activeCapture;
  activeCapture = capture(initial).finally(() => { activeCapture = undefined; });
  return activeCapture;
}

async function capture(initial: boolean): Promise<void> {
  if (capturing) return;
  capturing = true;
  rereadButton.disabled = true;
  showCaptureState(initial ? "正在识别当前页面…" : "正在重新识别；人工修改会保留…", "loading");

  try {
    const requestedSource = new URLSearchParams(location.search).get("source");
    const tabs = requestedSource
      ? await chrome.tabs.query({ url: requestedSource })
      : await chrome.tabs.query({ currentWindow: true });
    const webTabs = tabs
      .filter((item) => /^https?:\/\//.test(item.url || ""))
      .sort((left, right) => (right.lastAccessed || 0) - (left.lastAccessed || 0));
    const tab = requestedSource ? tabs[0] : webTabs.find((item) => item.active) || webTabs[0];
    if (!tab?.id) throw new Error("无法读取当前标签页");

    sourceUrl = requestedSource || tab.url || sourceUrl;
    if (sourceUrl && !fieldValue("jobUrl")) setValue("jobUrl", sourceUrl);
    const picked = initial && sourceUrl ? await getPickedCapture(sourceUrl) : undefined;
    if (picked) {
      parsed = picked.data;
      setCandidates(picked.data.candidates || []);
      applyParsed(picked.data);
      const chosen = candidates.find((candidate) => candidate.id === activeCandidateId);
      if (chosen) {
        const savedValues = candidateValues.get(chosen.id);
        if (savedValues) applyFormValues(savedValues);
        else applyCandidate(chosen, false);
      }
      captureSucceeded = true;
      await clearPickedCapture();
      showCaptureState("已载入你从页面点选的职位卡片；请检查后保存。", "success");
      void persistDraft();
      return;
    }
    if (initial) await restoreDrafts();
    if (draftPendingForSource) void persistDraft();

    const response = await withContentScriptRecovery(
      () => sendTab<CaptureResponse>(tab.id!, { type: "capture-page" }),
      () => injectContentScript(tab.id!)
    );
    if (!response.ok || !response.data) throw new Error(response.error || "页面识别失败");

    parsed = response.data;
    setCandidates(response.data.candidates || []);
    const preserved = applyParsed(response.data);
    const activeCandidate = candidates.find((candidate) => candidate.id === activeCandidateId);
    if (activeCandidate) {
      const savedValues = candidateValues.get(activeCandidate.id);
      if (savedValues) applyFormValues(savedValues);
      else applyCandidate(activeCandidate, false);
    }
    captureSucceeded = true;
    const diagnostic = response.data.diagnostics[0];
    if (preserved > 0) {
      showCaptureState(`识别完成，已保留 ${preserved} 个人工修改字段。`, "success");
    } else if (diagnostic) {
      showCaptureState(`${diagnostic}；表单仍可手动修改。`, "loading");
    } else {
      showCaptureState(`已使用 ${response.data.source.parser} 识别；带色圆点字段建议人工确认。`, "success");
    }
  } catch (error) {
    captureSucceeded = false;
    if (!sourceUrl) sourceUrl = new URLSearchParams(location.search).get("source") || fieldValue("jobUrl");
    if (sourceUrl && !fieldValue("jobUrl")) setValue("jobUrl", sourceUrl);
    if (initial) await restoreDrafts();
    showCaptureState(`${errorMessage(error)}。识别未完成，但可随时手动填写。`, "error");
  } finally {
    capturing = false;
    rereadButton.disabled = false;
  }
}

async function startPagePicker(): Promise<void> {
  pickPageButton.disabled = true;
  showCaptureState("正在进入页面点选模式…", "loading");
  try {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const tab = tabs
      .filter((item) => /^https?:\/\//.test(item.url || ""))
      .sort((left, right) => (right.lastAccessed || 0) - (left.lastAccessed || 0))
      .find((item) => item.active) || tabs.find((item) => item.url === sourceUrl);
    if (!tab?.id) throw new Error("无法找到要点选的招聘页面");
    await withContentScriptRecovery(
      () => sendTab(tab.id!, { type: "start-page-picker" }),
      () => injectContentScript(tab.id!)
    );
    showCaptureState("请回到页面点击包含职位名和城市的完整卡片；按 Esc 可取消。", "success");
    setTimeout(() => window.close(), 320);
  } catch (error) {
    pickPageButton.disabled = false;
    showCaptureState(`无法进入页面点选：${errorMessage(error)}`, "error");
  }
}

function applyParsed(value: ParsedJobPage): number {
  const fields: Record<string, unknown> = {
    company: value.company,
    role: value.role,
    city: value.city,
    recruitmentType: value.recruitmentType,
    channel: value.channel,
    jobUrl: value.jobUrl,
    status: value.status,
    salary: value.salary,
    appliedAt: value.appliedAt || today(),
    statusUpdatedAt: today()
  };

  let preserved = 0;
  for (const [name, valueToApply] of Object.entries(fields)) {
    if (dirty.has(name)) {
      preserved += 1;
      continue;
    }
    if (valueToApply === undefined || valueToApply === null || valueToApply === "") continue;
    setValue(name, String(valueToApply || ""));
  }
  renderCityOptions(value.cityOptions || []);

  for (const [name, confidence] of Object.entries(value.confidence)) {
    const label = form.querySelector(`[data-field="${name}"]`);
    const level = confidence || "low";
    label?.setAttribute("data-confidence", level);
    const badge = label?.querySelector("i");
    if (badge) {
      badge.textContent = level === "low" ? "需确认" : level === "medium" ? "建议确认" : "";
      badge.setAttribute("aria-label", badge.textContent ? `识别置信度：${badge.textContent}` : "识别置信度：高");
    }
  }
  return preserved;
}

async function save(sync: boolean): Promise<void> {
  if (saving) return;
  if (initializationPromise) {
    showSaveState("正在完成页面识别，同时保留你的输入…", "loading");
    await initializationPromise;
  } else if (activeCapture) {
    showSaveState("正在完成页面识别，同时保留你的输入…", "loading");
    await activeCapture;
  }
  snapshotActiveCandidate();
  const selected = candidates.filter((candidate) => selectedCandidateIds.has(candidate.id));
  if (candidates.length > 0 && selected.length === 0) {
    showSaveState("请至少勾选一个要保存的职位。", "error");
    return;
  }
  const inputs = selected.length
    ? selected.map((candidate) => inputValue(valuesForCandidate(candidate)))
    : [inputValue()];
  const invalid = inputs.find((input) => !input.company || !input.role || !input.jobUrl);
  if (invalid) {
    showSaveState(`“${invalid.role || "未命名职位"}”还缺少公司、职位或职位链接，请先补齐。`, "error");
    return;
  }

  saving = true;
  setSaveBusy(true, sync);
  showSaveState(sync ? `正在保存并同步 ${inputs.length} 条记录…` : `正在保存 ${inputs.length} 条记录到工作台…`, "loading");

  try {
    const completed: SaveResponse[] = [];
    for (const input of inputs) {
      const response = await saveAttempt(sync, input);
      if (response) completed.push(response);
    }
    if (completed.length === 0) {
      showSaveButtonFeedback(sync, "未保存", "neutral");
      return;
    }

    const allCompleted = completed.length === inputs.length;
    let draftCleared = allCompleted;
    if (sourceUrl && allCompleted) {
      try {
        await sendRuntime({ type: "clear-draft", sourceUrl } as ExtensionMessage);
      } catch (error) {
        draftCleared = false;
        showDraftState(`正式记录已保存，但草稿清理失败：${errorMessage(error)}`, "error");
      }
    }
    if (draftCleared) showDraftState(`${completed.length} 条记录已正式保存，旧草稿已清除`, "success");
    else if (!allCompleted) showDraftState(`已保存 ${completed.length}/${inputs.length} 条；未完成记录仍保留为草稿`, "loading");

    const syncPending = sync && completed.some((response) => response.sync?.status !== "synced");
    const syncError = completed.find((response) => response.sync?.error)?.sync?.error;
    showSaveState(syncPending
      ? `已保存 ${completed.length} 条到工作台，但飞书尚未同步：${syncError || "请稍后在工作台重试"}`
      : sync
        ? completed.length === 1 ? "已保存到工作台，并已同步到飞书。" : `已保存 ${completed.length} 条到工作台，并已同步到飞书。`
        : completed.length === 1 ? "已正式保存到工作台；当前仅保存在本机。" : `已保存 ${completed.length} 条到工作台；当前仅保存在本机。`,
    syncPending ? "error" : "success");
    showSaveButtonFeedback(sync,
      syncPending ? completed.length === 1 ? "已保存，飞书待同步" : `${completed.length} 条已保存，待同步`
        : sync ? completed.length === 1 ? "已保存并同步" : `${completed.length} 条已保存并同步`
          : completed.length === 1 ? "已保存到工作台" : `${completed.length} 条已保存`,
      syncPending ? "pending" : "success");
    const captureResult = sync
      ? syncPending
        ? captureSucceeded ? "页面识别已完成；本地记录已保存，飞书待处理。" : "页面识别未完成；手工记录已保存，飞书待处理。"
        : captureSucceeded ? "页面识别已完成；记录已保存并同步。" : "页面识别未完成；手工记录已保存并同步。"
      : captureSucceeded ? "页面识别已完成；记录已保存在本地。" : "页面识别未完成；手工记录已保存在本地。";
    showCaptureState(captureResult, syncPending ? "error" : captureSucceeded ? "success" : "loading");
  } catch (error) {
    showSaveState(`保存失败：${errorMessage(error)}。草稿仍保留，可稍后重试。`, "error");
    showDraftState("正式保存未完成，当前输入仍保留为本机草稿", "loading");
    showSaveButtonFeedback(sync, "保存失败，请重试", "error");
  } finally {
    saving = false;
    setSaveBusy(false, sync);
  }
}

async function saveAttempt(sync: boolean, input: JobApplicationInput, replaceId?: string, allowDuplicate = false): Promise<SaveResponse | undefined> {
  const response = await sendRuntime<SaveResponse>({
    type: "save-record",
    input,
    sync,
    replaceId,
    allowDuplicate
  });

  if (!response.duplicate) return response;
  if (confirm("发现相同职位记录。要更新已有记录吗？")) {
    return saveAttempt(sync, input, response.duplicate.id);
  }
  if (confirm("是否仍然新增一条独立记录？")) {
    return saveAttempt(sync, input, undefined, true);
  }
  showSaveState("已取消正式保存，现有记录未改变，草稿继续保留。", "neutral");
  return undefined;
}

async function persistDraft(): Promise<void> {
  snapshotActiveCandidate();
  const revision = ++draftRevision;
  const draftSource = sourceUrl || UNRESOLVED_DRAFT_SOURCE;
  draftPendingForSource = !sourceUrl;
  const draft: JobFormDraft = {
    sourceUrl: draftSource,
    values: formValues(),
    dirtyFields: [...dirty],
    updatedAt: new Date().toISOString(),
    candidateState: {
      selectedIds: [...selectedCandidateIds],
      activeId: activeCandidateId || undefined,
      valuesById: Object.fromEntries(candidateValues)
    }
  };
  showDraftState("正在保存草稿…", "loading");
  try {
    await sendRuntime({ type: "save-draft", draft } as ExtensionMessage);
    if (revision === draftRevision) showDraftState("草稿已保存", "success");
  } catch (error) {
    if (revision === draftRevision) showDraftState(`草稿保存失败：${errorMessage(error)}`, "error");
  }
}

async function restoreDrafts(): Promise<void> {
  if (!sourceUrl) return;
  try {
    const [saved, unresolved] = await Promise.all([
      sendRuntime<DraftResponse>({ type: "get-draft", sourceUrl } as ExtensionMessage),
      sendRuntime<DraftResponse>({ type: "get-draft", sourceUrl: UNRESOLVED_DRAFT_SOURCE } as ExtensionMessage)
    ]);
    const draft = saved.draft || unresolved.draft;
    if (!draft) return;
    restoredCandidateState = draft.candidateState;

    const protectedFields = new Set(draft.dirtyFields || Object.entries(draft.values).filter(([, value]) => value !== "").map(([name]) => name));
    let restored = 0;
    for (const [name, value] of Object.entries(draft.values)) {
      if (dirty.has(name)) continue;
      if (value === "" && !protectedFields.has(name)) continue;
      setValue(name, value);
      if (protectedFields.has(name)) dirty.add(name);
      restored += 1;
    }
    if (unresolved.draft) {
      await sendRuntime({ type: "save-draft", draft: { ...unresolved.draft, sourceUrl } } as ExtensionMessage);
      await sendRuntime({ type: "clear-draft", sourceUrl: UNRESOLVED_DRAFT_SOURCE } as ExtensionMessage);
    }
    if (restored > 0) showDraftState(`已恢复草稿 · ${restored} 个字段`, "success");
  } catch (error) {
    showDraftState(`草稿读取失败：${errorMessage(error)}`, "error");
  }
}

function setCandidates(nextCandidates: ParsedJobCandidate[]): void {
  const restored = restoredCandidateState;
  if (restoredCandidateState) {
    activeCandidateId = restoredCandidateState.activeId || "";
    candidateValues = new Map(Object.entries(restoredCandidateState.valuesById || {}));
    restoredCandidateState = undefined;
  }
  candidates = nextCandidates;
  const availableIds = new Set(candidates.map((candidate) => candidate.id));
  candidateValues = new Map([...candidateValues].filter(([id]) => availableIds.has(id)));
  if (restored?.selectedIds) {
    selectedCandidateIds = new Set(restored.selectedIds.filter((id) => availableIds.has(id)));
  } else if (restored?.removedIds) {
    const removed = new Set(restored.removedIds);
    selectedCandidateIds = new Set(candidates.filter((candidate) => !removed.has(candidate.id)).map((candidate) => candidate.id));
  } else {
    selectedCandidateIds = new Set(candidates.map((candidate) => candidate.id));
  }
  if (!candidates.some((candidate) => candidate.id === activeCandidateId)) activeCandidateId = candidates[0]?.id || "";
  renderCandidates();
}

function renderCandidates(): void {
  candidateList.replaceChildren();
  candidatePanel.classList.toggle("hidden", candidates.length === 0);
  candidateCount.textContent = candidates.length ? `${selectedCandidateIds.size}/${candidates.length} 已勾选` : "";
  for (const candidate of candidates) {
    const card = document.createElement("div");
    card.className = "candidate-card";
    card.setAttribute("role", "listitem");
    card.classList.toggle("active", candidate.id === activeCandidateId);
    card.classList.toggle("selected", selectedCandidateIds.has(candidate.id));

    const toggle = document.createElement("label");
    toggle.className = "candidate-toggle";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedCandidateIds.has(candidate.id);
    checkbox.setAttribute("aria-label", `保存职位：${candidate.role}`);
    checkbox.addEventListener("change", () => toggleCandidate(candidate.id, checkbox.checked));
    toggle.append(checkbox);

    const select = document.createElement("button");
    select.type = "button";
    select.className = "candidate-select";
    select.setAttribute("aria-pressed", String(candidate.id === activeCandidateId));
    select.setAttribute("aria-label", `选择职位：${candidate.role}`);
    const role = document.createElement("strong");
    role.textContent = candidate.role;
    const meta = document.createElement("span");
    meta.textContent = [candidate.cities.length ? candidate.cities.join("、") : "城市待确认", candidate.recruitmentType, candidate.status, candidate.appliedAt]
      .filter(Boolean)
      .join(" · ");
    select.append(role, meta);
    select.addEventListener("click", () => selectCandidate(candidate.id));

    card.append(toggle, select);
    candidateList.append(card);
  }
  updateSaveButtonLabels();
}

function selectCandidate(id: string): void {
  const candidate = candidates.find((item) => item.id === id);
  if (!candidate) return;
  snapshotActiveCandidate();
  activeCandidateId = id;
  const savedValues = candidateValues.get(id);
  if (savedValues) applyFormValues(savedValues);
  else applyCandidate(candidate, false);
  renderCandidates();
  showCaptureState(`正在编辑“${candidate.role}”；复选框只控制是否保存，不会删除识别结果。`, "success");
  void persistDraft();
}

function toggleCandidate(id: string, selected: boolean): void {
  const candidate = candidates.find((item) => item.id === id);
  if (!candidate) return;
  if (selected) selectedCandidateIds.add(id);
  else selectedCandidateIds.delete(id);
  renderCandidates();
  showCaptureState(selected
    ? `已勾选“${candidate.role}”，本次将保存 ${selectedCandidateIds.size} 条。`
    : `已取消“${candidate.role}”；候选仍保留，可随时重新勾选。`, "success");
  void persistDraft();
}

function applyCandidate(candidate: ParsedJobCandidate, markDirty = true): void {
  if (candidate.company) setValue("company", candidate.company);
  setValue("role", candidate.role);
  if (candidate.jobUrl) setValue("jobUrl", candidate.jobUrl);
  setValue("city", candidate.cities[0] || "");
  if (candidate.status) setValue("status", candidate.status);
  if (candidate.appliedAt) setValue("appliedAt", candidate.appliedAt);
  if (candidate.recruitmentType) setValue("recruitmentType", candidate.recruitmentType);
  renderCityOptions(candidate.cities);
  if (markDirty) for (const field of ["company", "role", "jobUrl", "city", "status", "appliedAt", "recruitmentType"]) dirty.add(field);
}

function renderCityOptions(options: string[]): void {
  cityOptions.replaceChildren();
  cityOptions.classList.toggle("hidden", options.length === 0);
  for (const city of options) {
    const option = document.createElement("button");
    option.type = "button";
    option.className = "city-option";
    option.textContent = city;
    option.setAttribute("aria-pressed", String(fieldValue("city") === city));
    option.addEventListener("click", () => {
      setValue("city", city);
      dirty.add("city");
      renderCityOptions(options);
      showCaptureState(`城市已选择“${city}”。`, "success");
      void persistDraft();
    });
    cityOptions.append(option);
  }
}

function formValues(): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [name, value] of new FormData(form).entries()) values[name] = String(value);
  return values;
}

function snapshotActiveCandidate(): void {
  if (activeCandidateId) candidateValues.set(activeCandidateId, formValues());
}

function valuesForCandidate(candidate: ParsedJobCandidate): Record<string, string> {
  const saved = candidateValues.get(candidate.id);
  if (saved) return saved;
  return {
    ...formValues(),
    company: candidate.company || fieldValue("company"),
    role: candidate.role,
    city: candidate.cities[0] || "",
    jobUrl: candidate.jobUrl || sourceUrl,
    status: candidate.status || "已投递",
    appliedAt: candidate.appliedAt || today(),
    recruitmentType: candidate.recruitmentType || fieldValue("recruitmentType")
  };
}

function applyFormValues(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) setValue(name, value);
  const active = candidates.find((candidate) => candidate.id === activeCandidateId);
  renderCityOptions(active?.cities || []);
}

function inputValue(values?: Record<string, string>): JobApplicationInput {
  const data = values || formValues();
  const get = (name: string) => data[name] || "";
  return {
    company: get("company"),
    role: get("role"),
    city: get("city") || undefined,
    recruitmentType: (get("recruitmentType") || undefined) as JobApplicationInput["recruitmentType"],
    channel: get("channel") || undefined,
    jobUrl: get("jobUrl"),
    status: (get("status") || "已投递") as JobApplicationInput["status"],
    appliedAt: get("appliedAt") || undefined,
    statusUpdatedAt: get("statusUpdatedAt") || today(),
    salary: get("salary") || undefined,
    notes: get("notes") || undefined,
    tags: get("tags").split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
    source: {
      site: parsed?.source.site || "generic",
      capturedAt: new Date().toISOString(),
      parserVersion: parsed?.source.parserVersion || "0.1.0"
    }
  };
}

function setSaveBusy(value: boolean, sync: boolean): void {
  form.setAttribute("aria-busy", String(value));
  for (const button of saveButtons) button.disabled = value;
  if (value) {
    if (saveFeedbackTimer) clearTimeout(saveFeedbackTimer);
    const active = sync ? syncSaveButton : localSaveButton;
    active.dataset.state = "loading";
    active.textContent = sync ? "正在保存并同步…" : "正在保存…";
  } else if (!saveFeedbackTimer) {
    updateSaveButtonLabels();
  }
}

function updateSaveButtonLabels(): void {
  if (saving || saveFeedbackTimer) return;
  const count = candidates.length ? selectedCandidateIds.size : 1;
  localSaveButton.textContent = count > 1 ? `保存 ${count} 条到工作台` : "只保存到工作台";
  syncSaveButton.textContent = count > 1 ? `保存并同步 ${count} 条` : "保存到工作台并同步";
  const nothingSelected = candidates.length > 0 && count === 0;
  localSaveButton.disabled = nothingSelected;
  syncSaveButton.disabled = nothingSelected;
}

function showSaveButtonFeedback(sync: boolean, message: string, state: "success" | "error" | "pending" | "neutral"): void {
  const active = sync ? syncSaveButton : localSaveButton;
  active.dataset.state = state;
  active.textContent = message;
  if (saveFeedbackTimer) clearTimeout(saveFeedbackTimer);
  saveFeedbackTimer = setTimeout(() => {
    saveFeedbackTimer = undefined;
    delete localSaveButton.dataset.state;
    delete syncSaveButton.dataset.state;
    updateSaveButtonLabels();
  }, 3600);
}

function setValue(name: string, value: string): void {
  const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
  if (field) field.value = value;
}

function fieldValue(name: string): string {
  const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
  return field?.value || "";
}

function showCaptureState(message: string, state: NoticeState): void {
  showState(captureState, message, state);
}

function showDraftState(message: string, state: NoticeState): void {
  showState(draftState, message, state);
}

function showSaveState(message: string, state: NoticeState): void {
  showState(saveState, message, state);
}

function showState(element: HTMLElement, message: string, state: NoticeState): void {
  element.textContent = message;
  element.className = `notice ${state}`;
  element.setAttribute("role", state === "error" ? "alert" : "status");
  element.setAttribute("aria-live", state === "error" ? "assertive" : "polite");
}

async function openPage(message: ExtensionMessage, label: string): Promise<void> {
  try {
    await sendRuntime(message);
  } catch (error) {
    showSaveState(`无法打开${label}：${errorMessage(error)}`, "error");
  }
}

function today(): string {
  const value = new Date();
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sendRuntime<T = Record<string, unknown>>(message: ExtensionMessage): Promise<T> {
  return new Promise((resolve, reject) => chrome.runtime.sendMessage(message, (response: unknown) => {
    const runtimeError = chrome.runtime.lastError;
    if (runtimeError) {
      reject(new Error(runtimeError.message));
      return;
    }
    if (!response || typeof response !== "object") {
      reject(new Error("扩展后台未返回响应"));
      return;
    }
    const envelope = response as { ok?: boolean; error?: string };
    if (envelope.ok === false) {
      reject(new Error(envelope.error || "扩展后台操作失败"));
      return;
    }
    resolve(response as T);
  }));
}

function sendTab<T>(tabId: number, message: ExtensionMessage): Promise<T> {
  return new Promise((resolve, reject) => chrome.tabs.sendMessage(tabId, message, (response: unknown) => {
    const runtimeError = chrome.runtime.lastError;
    if (runtimeError) reject(new Error(runtimeError.message));
    else if (!response) reject(new Error("页面脚本未返回识别结果"));
    else resolve(response as T);
  }));
}

async function injectContentScript(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
  } catch (error) {
    throw new Error(`页面识别脚本加载失败：${errorMessage(error)}`);
  }
}
