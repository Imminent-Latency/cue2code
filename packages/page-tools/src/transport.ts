import type { PageToolsTransport } from "./types";

export function createCallbackTransport<TSubmission, TResult>(
  submitFn: (payload: TSubmission) => Promise<TResult>,
  id = "callback",
): PageToolsTransport<TSubmission, TResult> {
  return {
    id,
    submit: submitFn,
  };
}

export type HttpTransportOptions<TSubmission, TResult> = {
  endpoint: string;
  method?: "POST" | "PUT" | "PATCH";
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
  mapPayload?: (payload: TSubmission) => unknown;
  parseResponse?: (response: Response) => Promise<TResult>;
  fetchImpl?: typeof fetch;
  id?: string;
};

export function createHttpTransport<TSubmission, TResult = unknown>(
  options: HttpTransportOptions<TSubmission, TResult>,
): PageToolsTransport<TSubmission, TResult> {
  const method = options.method ?? "POST";
  const fetchImpl = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

  return {
    id: options.id ?? "http",
    submit: async (payload: TSubmission): Promise<TResult> => {
      const body = JSON.stringify(
        options.mapPayload ? options.mapPayload(payload) : payload,
      );
      const response = await fetchImpl(options.endpoint, {
        method,
        credentials: options.credentials,
        headers: {
          "Content-Type": "application/json",
          ...(options.headers ?? {}),
        },
        body,
      });

      if (!response.ok) {
        let message = `Request failed (${response.status})`;
        try {
          const text = await response.text();
          if (text) message = text.slice(0, 300);
        } catch {
          /* Keep HTTP status fallback. */
        }
        throw new Error(message);
      }

      if (options.parseResponse) {
        return options.parseResponse(response);
      }
      return (await response.json()) as TResult;
    },
  };
}
