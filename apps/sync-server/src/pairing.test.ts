import { describe, expect, it } from "vitest";
import { PairingSessions } from "./pairing";

const extensionId = "a".repeat(32);

describe("PairingSessions", () => {
  it("requires explicit approval before issuing a connected result", () => {
    const sessions = new PairingSessions(60_000);
    const session = sessions.start(extensionId, 1_000);
    expect(sessions.consume(session.id, session.pollSecret, extensionId, 1_001)).toBe("pending");
    expect(sessions.approve(session.id, session.approvalToken, 1_002)).toBe(extensionId);
    expect(sessions.consume(session.id, session.pollSecret, extensionId, 1_003)).toBe("connected");
    expect(() => sessions.consume(session.id, session.pollSecret, extensionId, 1_004)).toThrow("已过期");
  });

  it("rejects another extension and expired sessions", () => {
    const sessions = new PairingSessions(100);
    const session = sessions.start(extensionId, 1_000);
    expect(() => sessions.consume(session.id, session.pollSecret, "b".repeat(32), 1_001)).toThrow("无效");
    expect(() => sessions.approve(session.id, session.approvalToken, 1_101)).toThrow("已过期");
  });
});
