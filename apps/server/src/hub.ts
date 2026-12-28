import type { ServerEvent } from "@pos/contracts";

export interface Socket { send(data: string): void; }

export class Hub {
  private sockets = new Set<Socket>();
  add(s: Socket) { this.sockets.add(s); }
  remove(s: Socket) { this.sockets.delete(s); }
  broadcast(event: ServerEvent) {
    const data = JSON.stringify(event);
    for (const s of this.sockets) { try { s.send(data); } catch { this.sockets.delete(s); } }
  }
}
