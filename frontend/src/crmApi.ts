export interface CrmWorkspaceResponse<T> {
  workspace: T;
  revision: number;
  updatedAt: string | null;
}

export class CrmApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CrmApiError";
    this.status = status;
  }
}

async function readResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    throw new CrmApiError(payload.error || `تعذر الاتصال بقاعدة البيانات (${response.status})`, response.status);
  }
  return payload as T;
}

export async function getCrmWorkspace<T>(): Promise<CrmWorkspaceResponse<T>> {
  const response = await fetch("/api/crm/workspace");
  return readResponse<CrmWorkspaceResponse<T>>(response);
}

export async function saveCrmWorkspace<T>(
  workspace: T,
  expectedRevision: number
): Promise<CrmWorkspaceResponse<T>> {
  const response = await fetch("/api/crm/workspace", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspace, expectedRevision }),
  });
  return readResponse<CrmWorkspaceResponse<T>>(response);
}
