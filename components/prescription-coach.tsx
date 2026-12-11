"use client";
import { useRef, useState } from "react";
import { MessagesSquare, Send, Square } from "lucide-react";
import { Button } from "./ui";
import CoachText from "./coach-text";
import { AiFeedbackPrompt } from "./feedback";
import { api } from "@/lib/browser";
import type { LanguageId } from "@/lib/languages";
import type { PrescriptionOverrideInput } from "@/lib/skill-ratings";

export default function PrescriptionCoachDrawer({
  language,
  isPremium,
  currentSlug,
  disabled,
  onQuickOverride,
  onCoachApplied,
}: {
  language: LanguageId;
  isPremium: boolean;
  currentSlug?: string;
  disabled: boolean;
  onQuickOverride: (override: PrescriptionOverrideInput) => Promise<void>;
  onCoachApplied: (status: any) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [reply, setReply] = useState("");
  const [lastExchange, setLastExchange] = useState<{
    id: string;
    message: string;
    reply: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const coachAbort = useRef<AbortController | undefined>(undefined);
  const userStopped = useRef(false);

  const sendCoach = async () => {
    const text = draft.trim();
    if (!text || busy || stopping) return;
    const controller = new AbortController();
    coachAbort.current = controller;
    userStopped.current = false;
    setBusy(true);
    try {
      const res = await api(
        "/api/prescription",
        {
          action: "coach",
          message: text,
          language,
          isPremium,
        },
        { signal: controller.signal },
      );
      const nextReply = String(res.reply ?? "");
      setReply(nextReply);
      setLastExchange(
        nextReply
          ? { id: crypto.randomUUID(), message: text, reply: nextReply }
          : null,
      );
      setDraft("");
      onCoachApplied(res);
    } catch (e) {
      if (!userStopped.current && !controller.signal.aborted) {
        setReply(e instanceof Error ? e.message : "Adjustment failed.");
      }
    } finally {
      if (coachAbort.current === controller) coachAbort.current = undefined;
      setBusy(false);
    }
  };

  const stopCoach = async () => {
    if (stopping) return;
    userStopped.current = true;
    setStopping(true);
    coachAbort.current?.abort();
    try {
      await api("/api/prescription", { action: "stop-coach" });
    } catch {
      /* Ignore transient stop errors; local state resets cleanly. */
    } finally {
      setBusy(false);
      setStopping(false);
    }
  };

  if (!open) {
    return (
      <Button
        className="text-button"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        <MessagesSquare size={14} /> Adjust with coach
      </Button>
    );
  }

  return (
    <div className="prescription-coach-drawer">
      <div className="prescription-coach-head">
        <strong>Adjust today’s problem</strong>
        <Button className="text-button" onClick={() => setOpen(false)}>
          Close
        </Button>
      </div>
      <div className="prescription-coach-chips">
        <Button
          className="text-button"
          disabled={disabled || busy}
          onClick={() =>
            void onQuickOverride({ maxMinutes: 15, excludeSlug: currentSlug })
          }
        >
          15 min or less
        </Button>
        <Button
          className="text-button"
          disabled={disabled || busy}
          onClick={() =>
            void onQuickOverride({
              slotOverride: "easy-reinforcement",
              excludeSlug: currentSlug,
            })
          }
        >
          Easier win
        </Button>
        <Button
          className="text-button"
          disabled={disabled || busy}
          onClick={() =>
            void onQuickOverride({
              slotOverride: "stretch",
              excludeSlug: currentSlug,
            })
          }
        >
          Stretch challenge
        </Button>
        <Button
          className="text-button"
          disabled={disabled || busy}
          onClick={() =>
            void onQuickOverride({
              domainPoolOverride: [
                "graphs-search",
                "dynamic-programming",
                "binary-search",
              ],
              excludeSlug: currentSlug,
            })
          }
        >
          Graphs / DP / BS pool
        </Button>
      </div>
      <div className="prescription-coach-input-row">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void sendCoach();
            }
          }}
          placeholder="e.g. Give me Graphs or DP under 20 minutes"
          disabled={disabled || busy || stopping}
        />
        {busy || stopping ? (
          <Button
            type="button"
            className="button secondary compact stop-agent"
            disabled={stopping}
            onClick={() => void stopCoach()}
          >
            <Square size={14} fill="currentColor" />{" "}
            {stopping ? "Stopping…" : "Stop"}
          </Button>
        ) : (
          <Button
            className="button secondary compact"
            disabled={disabled || !draft.trim()}
            onClick={() => void sendCoach()}
          >
            <Send size={14} /> Apply
          </Button>
        )}
      </div>
      {reply && (
        <div
          className="prescription-coach-reply"
          data-report-region="prescription"
          data-report-label="Recommendation adjustment reply"
        >
          <CoachText className="small">{reply}</CoachText>
          {lastExchange && (
            <AiFeedbackPrompt
              variant="inline"
              target={{
                kind: "prescription-coach",
                interactionId: lastExchange.id,
                message: lastExchange.message,
                reply: lastExchange.reply,
                ...(currentSlug ? { slug: currentSlug } : {}),
                language,
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
