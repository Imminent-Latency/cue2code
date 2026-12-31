import type {
  A2aAgentTarget,
  AgentClientAdapter,
  AgentFeedbackPayload,
  AgentRunStatus,
  AgentStreamEvent,
} from "@cue2code/page-tools";
import type { RunMessage } from "./chat-state";
import type { NativeHostRequest } from "./protocol";

type PromptRequest = Extract<NativeHostRequest, { action: "prompt" }>;

export type AcpTurn = Omit<PromptRequest, "reqId" | "action">;

export type A2aTurn = {
  targetId: string;
  feedback?: AgentFeedbackPayload;
  followUpText?: string;
  contextId?: string;
  taskId?: string;
};

export type TurnRunnerDeps = {
  native: {
    startPromptStream: (
      payload: PromptRequest,
      callbacks: {
        onEvent: (event: AgentStreamEvent) => void;
        onError: (message: string) => void;
        onFinish: () => void;
      },
    ) => void;
    cancelPromptStream: (requestId: string, sessionId?: string) => void;
  };
  a2aClient: AgentClientAdapter<A2aAgentTarget>;
  /** A saved agent with its credentials. Rejects when it was removed. */
  readTarget: (targetId: string) => Promise<A2aAgentTarget>;
  /** Called with true when the first turn starts and false when the last one ends. */
  onBusyChange?: (busy: boolean) => void;
};

/** Runs agent turns for the background. A turn ends with exactly one result or error. */
export class TurnRunner {
  private readonly cancels = new Map<string, () => void>();

  constructor(private readonly deps: TurnRunnerDeps) {}

  private track(requestId: string, cancel: () => void, emit: (message: RunMessage) => void) {
    this.cancels.set(requestId, cancel);
    if (this.cancels.size === 1) this.deps.onBusyChange?.(true);
    return (message: RunMessage) => {
      if (!this.cancels.delete(requestId)) return;
      if (this.cancels.size === 0) this.deps.onBusyChange?.(false);
      emit(message);
    };
  }

  cancel(requestId: string): void {
    this.cancels.get(requestId)?.();
  }

  startA2a(requestId: string, turn: A2aTurn, emit: (message: RunMessage) => void): void {
    const { targetId, ...request } = turn;
    const controller = new AbortController();
    let { taskId } = turn;
    const target = this.deps.readTarget(targetId);
    const finish = this.track(
      requestId,
      () => {
        controller.abort();
        target
          .then((to) => this.deps.a2aClient.cancel({ target: to, taskId }))
          .catch(() => {
            // The local request is already aborted; the agent may not support canceling.
          });
      },
      emit,
    );
    target
      .then((to) =>
        this.deps.a2aClient.sendTurn({
          ...request,
          target: { ...to, transportMode: "direct" },
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === "session" && event.taskId) taskId = event.taskId;
            emit({ type: "event", requestId, event });
          },
        }),
      )
      .then(
        (result) => finish({ type: "result", requestId, result }),
        (err: unknown) =>
          finish({
            type: "error",
            requestId,
            message: err instanceof Error ? err.message : String(err),
          }),
      );
  }

  /** `prepare` decides where the agent works and what it is told. The turn fails if it rejects. */
  startAcp(
    requestId: string,
    prepare: () => Promise<AcpTurn>,
    emit: (message: RunMessage) => void,
  ): void {
    let sessionId: string | undefined;
    let status: AgentRunStatus = "working";
    let text = "";
    let error: string | undefined;
    let started = false;
    let canceled = false;
    const thoughts: string[] = [];
    const tools = new Map<string, Extract<AgentStreamEvent, { type: "tool" }>["step"]>();

    const finish = this.track(
      requestId,
      () => {
        canceled = true;
        if (started) this.deps.native.cancelPromptStream(requestId, sessionId);
      },
      emit,
    );
    const finishWithResult = () =>
      finish({
        type: "result",
        requestId,
        result: {
          status,
          text,
          thoughts,
          ...(sessionId ? { sessionId } : {}),
          artifacts: [],
          tools: [...tools.values()],
          usedTransport: "local-acp",
          ...(error ? { error } : {}),
        },
      });

    prepare().then(
      (turn) => {
        sessionId = turn.sessionId;
        if (canceled) {
          status = "canceled";
          finishWithResult();
          return;
        }
        started = true;
        this.deps.native.startPromptStream(
          { reqId: requestId, action: "prompt", ...turn },
          {
            onEvent: (event) => {
              if (event.type === "session" && event.sessionId) {
                sessionId = event.sessionId;
              } else if (event.type === "status") {
                status = event.status;
              } else if (event.type === "thought") {
                thoughts.push(event.delta);
              } else if (event.type === "text") {
                text = event.replace ? event.delta : text + event.delta;
              } else if (event.type === "tool") {
                tools.set(event.step.id, event.step);
              } else if (event.type === "error") {
                error = event.message;
                status = "failed";
              } else if (event.type === "done") {
                status = event.status;
                if (event.text && !text) text = event.text;
              }
              emit({ type: "event", requestId, event });
            },
            onError: (message) => {
              error = message;
              status = "failed";
              emit({ type: "event", requestId, event: { type: "error", message } });
            },
            onFinish: finishWithResult,
          },
        );
      },
      (err: unknown) => {
        if (canceled) {
          status = "canceled";
          finishWithResult();
          return;
        }
        finish({
          type: "error",
          requestId,
          message: err instanceof Error ? err.message : String(err),
        });
      },
    );
  }
}
