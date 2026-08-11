import { describe, expect, it, vi } from "vitest";
import { isMissingContentScriptError, withContentScriptRecovery } from "./content-script-recovery";

describe("content script recovery", () => {
  it("injects the content script and retries when an existing tab has no receiver", async () => {
    const send = vi.fn()
      .mockRejectedValueOnce(new Error("Could not establish connection. Receiving end does not exist."))
      .mockResolvedValueOnce({ ok: true });
    const inject = vi.fn().mockResolvedValue(undefined);

    await expect(withContentScriptRecovery(send, inject)).resolves.toEqual({ ok: true });
    expect(inject).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("does not inject for an unrelated page-script error", async () => {
    const send = vi.fn().mockRejectedValue(new Error("page parser failed"));
    const inject = vi.fn().mockResolvedValue(undefined);

    await expect(withContentScriptRecovery(send, inject)).rejects.toThrow("page parser failed");
    expect(inject).not.toHaveBeenCalled();
  });

  it("recognizes both Chrome missing-receiver messages", () => {
    expect(isMissingContentScriptError(new Error("Receiving end does not exist."))).toBe(true);
    expect(isMissingContentScriptError(new Error("Could not establish connection."))).toBe(true);
  });
});
