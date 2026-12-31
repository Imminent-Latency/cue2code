export type ContextGetter<TPart> = () => TPart;

export class ContextRegistry<TPart, TMerged = TPart> {
  private readonly getters = new Map<string, ContextGetter<TPart>>();
  private readonly merge: (parts: readonly TPart[]) => TMerged;

  constructor(merge?: (parts: readonly TPart[]) => TMerged) {
    this.merge =
      merge ??
      ((parts) => {
        const merged: Record<string, unknown> = {};
        for (const part of parts) {
          if (part && typeof part === "object") {
            Object.assign(merged, part);
          }
        }
        return merged as TMerged;
      });
  }

  register(id: string, getter: ContextGetter<TPart>): () => void {
    this.getters.set(id, getter);
    return () => {
      if (this.getters.get(id) === getter) {
        this.getters.delete(id);
      }
    };
  }

  collect(): TMerged {
    const parts: TPart[] = [];
    for (const getter of this.getters.values()) {
      try {
        parts.push(getter());
      } catch {
        /* Ignore transient getter errors during snapshot collection. */
      }
    }
    return this.merge(parts);
  }
}
