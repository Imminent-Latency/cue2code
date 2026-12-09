export class SpellingClient {
  private worker?: Worker;
  private next = 0;
  private pending = new Map<
    number,
    {
      resolve: (result: any) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readonly workerUrl: string;

  constructor(workerUrl = "/spell/worker.js") {
    this.workerUrl = workerUrl;
  }

  request<T>(data: Record<string, unknown>): Promise<T> {
    if (!this.worker) {
      this.worker = new Worker(this.workerUrl);
      this.worker.onmessage = ({ data: msg }) => {
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.pending.delete(msg.id);
        msg.error
          ? pending.reject(new Error(msg.error))
          : pending.resolve(msg.result);
      };
      this.worker.onerror = () => this.dispose();
    }
    return new Promise<T>((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(() => this.dispose(), 15000);
      this.pending.set(id, { resolve, reject, timer });
      this.worker!.postMessage({ ...data, id });
    });
  }

  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Spell check unavailable"));
    }
    this.pending.clear();
  }
}
