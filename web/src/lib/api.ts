import * as v from 'valibot';

export interface ApiErrorBody {
  code: string;
  message: string;
  fields?: Record<string, string>;
}

const ApiErrorEnvelopeSchema = v.object({
  error: v.object({
    code: v.string(),
    message: v.string(),
    fields: v.nullish(v.record(v.string(), v.string())),
  }),
});

export const HealthResponseSchema = v.object({
  status: v.string(),
  app: v.string(),
  version: v.string(),
  uptimeMs: v.number(),
});

export type HealthResponse = v.InferOutput<typeof HealthResponseSchema>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Record<string, string>;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code;
    this.fields = body.fields;
  }
}

export async function apiFetch<
  TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>,
>(path: string, schema: TSchema, init?: RequestInit): Promise<v.InferOutput<TSchema>> {
  const headers = new Headers(init?.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  const isNonJsonBody =
    init?.body instanceof FormData ||
    init?.body instanceof URLSearchParams ||
    init?.body instanceof Blob ||
    init?.body instanceof ArrayBuffer ||
    ArrayBuffer.isView(init?.body);
  if (init?.body != null && !isNonJsonBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let body: ApiErrorBody = {
      code: 'request_failed',
      message: `Request failed with status ${response.status}`,
    };
    try {
      const raw: unknown = await response.json();
      const parsed = v.safeParse(ApiErrorEnvelopeSchema, raw);
      if (parsed.success) {
        body = {
          code: parsed.output.error.code,
          message: parsed.output.error.message,
          fields: parsed.output.error.fields ?? undefined,
        };
      }
    } catch {
      // Non-JSON error body; keep fallback.
    }
    throw new ApiError(response.status, body);
  }

  if (response.status === 204 || response.status === 205) {
    return v.parse(schema, undefined);
  }

  const raw: unknown = await response.json();
  return v.parse(schema, raw);
}

export function fetchHealth(): Promise<HealthResponse> {
  return apiFetch('/api/v1/health', HealthResponseSchema);
}
