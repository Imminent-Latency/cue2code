"use client";

import { useEffect } from "react";
import { api, bridge } from "@/lib/browser";
import type { LocalOllamaConnection } from "@/lib/local-ollama-bridge";

/**
 * Polls `/api/agent/local-llm` while enabled and relays localhost AI HTTP
 * requests (e.g. Local Ollama at 127.0.0.1:11434) through the Cue2Code Bridge
 * browser extension so both local and hosted deployments reach local models.
 */
export function useLocalLlmBridge(
  connection: LocalOllamaConnection,
  enabled: boolean,
) {
  const extReachable = connection.bridgeReachable;
  const hasPermission = connection.hasPermission;
  const version = connection.version ?? "";

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let polling = false;
    const working = new Set<string>();

    const poll = async () => {
      if (polling || stopped) return;
      polling = true;
      try {
        const params = new URLSearchParams({
          ext: extReachable ? "1" : "0",
          perm: hasPermission ? "1" : "0",
          ...(version ? { v: version } : {}),
        });
        const { jobs } = await api(`/api/agent/local-llm?${params.toString()}`);
        if (!Array.isArray(jobs)) return;
        for (const job of jobs) {
          if (!job?.id || working.has(job.id)) continue;
          working.add(job.id);
          void (async () => {
            try {
              const bridgeTimeoutMs = Math.min(
                300_000,
                Math.max(45_000, (Number(job.timeoutMs) || 120_000) + 10_000),
              );
              const result = await bridge(
                "localLlmRequest",
                {
                  url: job.url,
                  method: job.method,
                  headers: job.headers,
                  ...(job.body !== undefined ? { body: job.body } : {}),
                  timeoutMs: job.timeoutMs,
                },
                { timeoutMs: bridgeTimeoutMs },
              );
              if (!stopped) {
                await api("/api/agent/local-llm", {
                  id: job.id,
                  result,
                });
              }
            } catch (e) {
              if (!stopped) {
                const msg = e instanceof Error ? e.message : String(e);
                const code = (e as { code?: unknown })?.code;
                await api("/api/agent/local-llm", {
                  id: job.id,
                  error: msg.slice(0, 2000),
                  ...(typeof code === "string" ? { errorCode: code } : {}),
                }).catch(() => {});
              }
            } finally {
              working.delete(job.id);
            }
          })();
        }
      } catch {
        /* Keep polling quietly until tab closes or settings change. */
      } finally {
        polling = false;
      }
    };

    void poll();
    const timer = setInterval(() => void poll(), 500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [enabled, extReachable, hasPermission, version]);
}
