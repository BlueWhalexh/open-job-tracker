import { extractCandidateFromElement, parseJobPage, type ParsedJobPage } from "@jobtracker/parsers";
import type { ExtensionMessage } from "./messages";
import { setPickedCapture } from "./storage";

let stopPicker: (() => void) | undefined;

chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  if (message.type === "capture-page") {
    void captureStablePage().then(
      (data) => sendResponse({ ok: true, data }),
      (error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : "页面识别失败" })
    );
    return true;
  }
  if (message.type === "start-page-picker") {
    startPagePicker();
    sendResponse({ ok: true });
  }
  return false;
});

async function captureStablePage(): Promise<ParsedJobPage> {
  let best = parseJobPage(document, location.href);
  let bestScore = captureScore(best);
  const collectionPage = /\/(?:apply|history|applications?|records?|deliver(?:y|ies)|submissions?)(?:\/|$)/i.test(location.pathname)
    || (best.candidates?.length || 0) > 1;
  if (!collectionPage && bestScore >= 8) return best;

  let lastSignature = candidateSignature(best);
  let stableRounds = 0;
  let elapsed = 0;
  // Heavy SPAs often render the shell first and append application cards later.
  // Sample at a small, fixed budget and stop only after the candidate set itself
  // is stable; a single high-scoring card must not end collection early.
  for (const delay of [250, 350, 500, 700, 900]) {
    await wait(delay);
    elapsed += delay;
    const candidate = parseJobPage(document, location.href);
    const score = captureScore(candidate);
    const signature = candidateSignature(candidate);
    if (score > bestScore || (score === bestScore && signature.length > lastSignature.length)) {
      best = candidate;
      bestScore = score;
    }
    stableRounds = signature && signature === lastSignature ? stableRounds + 1 : 0;
    lastSignature = signature;
    if (collectionPage && elapsed >= 1100 && stableRounds >= 1 && (candidate.candidates?.length || 0) > 0) break;
    if (!collectionPage && bestScore >= 8) break;
  }
  return best;
}

function candidateSignature(value: ParsedJobPage): string {
  return (value.candidates || [])
    .map((candidate) => `${candidate.id}:${candidate.role}:${candidate.cities.join("、")}`)
    .sort()
    .join("|");
}

function captureScore(value: ParsedJobPage): number {
  const candidates = (value.candidates || []).filter((candidate) => !isPlaceholderRole(candidate.role));
  let score = Math.min(12, candidates.length * 6);
  if (value.company) score += value.confidence.company === "high" ? 3 : 1;
  if (value.role && !isPlaceholderRole(value.role)) score += value.confidence.role === "high" ? 4 : value.confidence.role === "medium" ? 3 : 1;
  if (value.city) score += 2;
  return score;
}

function isPlaceholderRole(value: string): boolean {
  return /^(?:jobs?|careers?|招聘|职位|人才招聘|人才中心|加载中|正在加载(?:职位)?…?|暂无(?:职位|数据)|请选择)$/i.test(value.trim());
}

function startPagePicker(): void {
  stopPicker?.();
  const frame = document.createElement("div");
  const notice = document.createElement("div");
  frame.setAttribute("data-ojt-picker", "frame");
  notice.setAttribute("data-ojt-picker", "notice");
  Object.assign(frame.style, {
    position: "fixed", zIndex: "2147483646", pointerEvents: "none", display: "none",
    border: "2px solid #176b52", borderRadius: "12px", background: "rgba(23,107,82,.08)",
    boxShadow: "0 0 0 4px rgba(23,107,82,.14)", transition: "all 80ms ease"
  });
  Object.assign(notice.style, {
    position: "fixed", zIndex: "2147483647", left: "50%", top: "18px", transform: "translateX(-50%)",
    maxWidth: "min(520px,calc(100vw - 32px))", padding: "12px 16px", borderRadius: "14px",
    color: "#fff", background: "rgba(29,29,31,.92)", boxShadow: "0 12px 36px rgba(0,0,0,.22)",
    font: "600 14px/1.45 -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif", pointerEvents: "none"
  });
  notice.textContent = "移动鼠标选择一条职位卡片，单击确认；按 Esc 取消";
  document.documentElement.append(frame, notice);

  let current: Element | undefined;
  const move = (event: MouseEvent) => {
    const target = event.target instanceof Element ? chooseVisualBoundary(event.target) : undefined;
    if (!target || target === current) return;
    current = target;
    const box = target.getBoundingClientRect();
    Object.assign(frame.style, {
      display: "block", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`
    });
  };
  const click = async (event: MouseEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const target = current || (event.target instanceof Element ? event.target : undefined);
    if (!target) return;
    try {
      const base = parseJobPage(document, location.href);
      const candidate = extractCandidateFromElement(target, {
        company: base.company,
        pageUrl: location.href,
        defaultRecruitmentType: base.recruitmentType
      });
      if (!candidate) {
        notice.textContent = "这个区域没有识别到职位，请点击包含职位名和地点的完整卡片";
        notice.style.background = "rgba(157,51,43,.94)";
        return;
      }
      const data: ParsedJobPage = {
        ...base,
        company: candidate.company || base.company,
        role: candidate.role,
        city: candidate.cities[0],
        cityOptions: candidate.cities,
        candidates: [candidate],
        recruitmentType: candidate.recruitmentType || base.recruitmentType,
        status: candidate.status || base.status,
        appliedAt: candidate.appliedAt,
        confidence: {
          ...base.confidence,
          company: base.company ? "medium" : "low",
          role: "high",
          city: candidate.cities.length ? "high" : "low",
          recruitmentType: candidate.recruitmentType ? "medium" : "low",
          status: candidate.status ? "medium" : "low"
        },
        diagnostics: ["已按你在页面中点选的职位卡片识别；保存前仍可修改任意字段"]
      };
      await setPickedCapture({ sourceUrl: location.href, data, createdAt: new Date().toISOString() });
      cleanup();
      showSuccessToast("职位卡片已选中，重新打开 JobTracker 即可继续保存");
    } catch (error) {
      notice.textContent = `点选结果保存失败：${error instanceof Error ? error.message : String(error)}`;
      notice.style.background = "rgba(157,51,43,.94)";
    }
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") cleanup();
  };
  const cleanup = () => {
    document.removeEventListener("mousemove", move, true);
    document.removeEventListener("click", click, true);
    document.removeEventListener("keydown", keydown, true);
    frame.remove();
    notice.remove();
    stopPicker = undefined;
  };
  stopPicker = cleanup;
  document.addEventListener("mousemove", move, true);
  document.addEventListener("click", click, true);
  document.addEventListener("keydown", keydown, true);
}

function chooseVisualBoundary(target: Element): Element {
  const semantic = target.closest("article,li,tr,[role='listitem'],[data-job-id],[data-position-id],[data-application-id],[class*='job-card' i],[class*='position-card' i],[class*='application-card' i]");
  if (semantic && visibleText(semantic).length <= 2400) return semantic;
  let current = target;
  let fallback = target;
  for (let depth = 0; current.parentElement && depth < 7; depth += 1) {
    const parent = current.parentElement;
    const value = visibleText(parent);
    if (value.length > 2400) break;
    fallback = parent;
    if (/(?:工作地点|意向城市|城市|投递时间|申请时间)\s*[：:]?/.test(value) || parent.querySelector("[data-city],[itemprop='addressLocality']")) return parent;
    current = parent;
  }
  return fallback;
}

function visibleText(element: Element): string {
  return String(element.textContent || "").replace(/\s+/g, " ").trim();
}

function showSuccessToast(message: string): void {
  const toast = document.createElement("div");
  toast.setAttribute("data-ojt-picker", "success");
  toast.textContent = message;
  Object.assign(toast.style, {
    position: "fixed", zIndex: "2147483647", left: "50%", top: "18px", transform: "translateX(-50%)",
    maxWidth: "min(520px,calc(100vw - 32px))", padding: "12px 16px", borderRadius: "14px",
    color: "#fff", background: "rgba(23,107,82,.95)", boxShadow: "0 12px 36px rgba(0,0,0,.22)",
    font: "600 14px/1.45 -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif"
  });
  document.documentElement.append(toast);
  setTimeout(() => toast.remove(), 3200);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
