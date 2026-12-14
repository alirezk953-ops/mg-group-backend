export type OpsLevel = "info" | "warn" | "error";
export function logOps(level: OpsLevel, event: string, data: Record<string, unknown> = {}) {
  const payload = { ts: new Date().toISOString(), level, event, ...data };
  const line = JSON.stringify(payload);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
