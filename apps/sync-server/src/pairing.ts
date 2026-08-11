import { randomBytes, timingSafeEqual } from "node:crypto";

type PairingSession = {
  id: string;
  pollSecret: string;
  approvalToken: string;
  extensionId: string;
  expiresAt: number;
  approved: boolean;
};

export type PairingStart = Pick<PairingSession, "id" | "pollSecret" | "approvalToken" | "extensionId" | "expiresAt">;

export class PairingSessions {
  private readonly sessions = new Map<string, PairingSession>();

  constructor(private readonly ttlMs = 5 * 60_000) {}

  start(extensionId: string, now = Date.now()): PairingStart {
    this.cleanup(now);
    if (!/^[a-p]{32}$/.test(extensionId)) throw new Error("扩展身份无效");
    const session: PairingSession = {
      id: token(18),
      pollSecret: token(24),
      approvalToken: token(24),
      extensionId,
      expiresAt: now + this.ttlMs,
      approved: false
    };
    this.sessions.set(session.id, session);
    return session;
  }

  approve(id: string, approvalToken: string, now = Date.now()): string {
    const session = this.require(id, now);
    if (!safeEqual(session.approvalToken, approvalToken)) throw new Error("连接确认已失效");
    session.approved = true;
    return session.extensionId;
  }

  inspectApproval(id: string, approvalToken: string, now = Date.now()): string {
    const session = this.require(id, now);
    if (!safeEqual(session.approvalToken, approvalToken)) throw new Error("连接确认已失效");
    return session.extensionId;
  }

  consume(id: string, pollSecret: string, extensionId: string, now = Date.now()): "pending" | "connected" {
    const session = this.require(id, now);
    if (!safeEqual(session.pollSecret, pollSecret) || session.extensionId !== extensionId) throw new Error("连接会话无效");
    if (!session.approved) return "pending";
    this.sessions.delete(id);
    return "connected";
  }

  private require(id: string, now: number): PairingSession {
    this.cleanup(now);
    const session = this.sessions.get(id);
    if (!session) throw new Error("连接会话已过期，请重新发起");
    return session;
  }

  private cleanup(now: number): void {
    for (const [id, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(id);
    }
  }
}

function token(size: number): string {
  return randomBytes(size).toString("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
