export class ClientApiError extends Error {
  constructor(public code: string, public fields?: Record<string, string>, public retryAt?: string,
    public current?: unknown) {
    super(code);
  }
}

export async function mutate<Result>(
  path: string,
  input: unknown,
  options: { method?: string; key?: string; signal?: AbortSignal } = {},
) {
  const response = await fetch(path, {
    method: options.method ?? "POST",
    headers: { "Content-Type": "application/json", ...(options.key ? { "Idempotency-Key": options.key } : {}) },
    body: JSON.stringify(input),
    signal: options.signal,
  });
  return parseResult<Result>(response);
}

export async function readApi<Result>(path: string) {
  return parseResult<Result>(await fetch(path, { cache: "no-store" }));
}

export function recoverFamilyAccess(error: unknown) {
  if (!(error instanceof ClientApiError)) return false;
  if (error.code === "AUTH_REQUIRED") window.location.replace("/login");
  else if (error.code === "FAMILY_REQUIRED") window.location.replace("/family/setup");
  else return false;
  return true;
}

async function parseResult<Result>(response: Response) {
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new ClientApiError(result?.error?.code ?? "TEMPORARY_UNAVAILABLE", result?.error?.fields,
      result?.error?.retryAt, result?.error?.current);
  }
  return result as Result;
}
