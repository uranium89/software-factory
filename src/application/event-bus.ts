import type { RunEvent } from "../domain/schemas.ts";
import type { EventBusPort } from "../ports/index.ts";

export class InMemoryEventBus implements EventBusPort {
  private readonly listeners = new Set<(event: RunEvent) => void>();
  private readonly history: RunEvent[] = [];

  publish(event: RunEvent): void {
    this.history.push(event);
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  subscribe(listener: (event: RunEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getHistory(): readonly RunEvent[] {
    return this.history;
  }
}
