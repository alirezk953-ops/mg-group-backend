import prisma from "./prisma";
import { logOps } from "./opsLog";

type MemEntry = { value: any; expiresAt: number; kind: string };
const mem = new Map<string, MemEntry>();

function now() { return Date.now(); }

function memGet(key: string): any | null {
  const e = mem.get(key);
  if (!e) return null;
  if (e.expiresAt <= now()) { mem.delete(key); return null; }
  return e.value;
}

function memSet(key: string, kind: string, value: any, ttlMs: number) {
  mem.set(key, { value, expiresAt: now() + ttlMs, kind });
}

function memDelete(key: string) { mem.delete(key); }

export async function botStateGet<T = any>(key: string): Promise<T | null> {
  try {
    const row = await (prisma as any).botSessionState.findUnique({ where: { id: key } });
    if (!row) return memGet(key);
    if (new Date(row.expiresAt).getTime() <= now()) {
      // best effort cleanup
      (prisma as any).botSessionState.delete({ where: { id: key } }).catch(() => {});
      memDelete(key);
      return null;
    }
    return (row.payload as T) ?? null;
  } catch (err: any) {
    logOps("warn", "bot_state.get_fallback_memory", { key, error: err?.message || String(err) });
    return memGet(key);
  }
}

export async function botStateSet(key: string, kind: string, value: any, ttlMs: number): Promise<void> {
  const expiresAt = new Date(now() + ttlMs);
  memSet(key, kind, value, ttlMs); // always keep memory fallback fresh
  try {
    await (prisma as any).botSessionState.upsert({
      where: { id: key },
      create: { id: key, kind, payload: value, expiresAt },
      update: { kind, payload: value, expiresAt },
    });
  } catch (err: any) {
    logOps("warn", "bot_state.set_fallback_memory", { key, kind, error: err?.message || String(err) });
  }
}

export async function botStateDelete(key: string): Promise<void> {
  memDelete(key);
  try { await (prisma as any).botSessionState.delete({ where: { id: key } }); } catch {}
}

/** Atomic dedupe claim: returns true if this caller claimed the key (first time / expired). */
export async function botStateClaim(key: string, kind: string, ttlMs: number): Promise<boolean> {
  const expiresAt = new Date(now() + ttlMs);
  try {
    // delete expired row if any, then insert
    await (prisma as any).botSessionState.deleteMany({ where: { id: key, expiresAt: { lte: new Date() } } });
    await (prisma as any).botSessionState.create({ data: { id: key, kind, payload: { claimedAt: new Date().toISOString() }, expiresAt } });
    memSet(key, kind, true, ttlMs);
    return true;
  } catch (e: any) {
    // unique conflict => already claimed
    if (e?.code === "P2002") return false;
    // DB unavailable: fall back to memory
    logOps("warn", "bot_state.claim_fallback_memory", { key, kind, error: e?.message || String(e) });
    const existing = memGet(key);
    if (existing) return false;
    memSet(key, kind, true, ttlMs);
    return true;
  }
}

export async function botStateCleanupExpired(limit = 200): Promise<number> {
  try {
    const r = await (prisma as any).botSessionState.deleteMany({ where: { expiresAt: { lte: new Date() } } });
    return r.count || 0;
  } catch {
    return 0;
  }
}
