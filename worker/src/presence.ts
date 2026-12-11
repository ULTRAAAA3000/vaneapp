/**
 * Live presence of a workspace, in real time: one Durable Object per workspace keeps the open WebSockets of the team and passes every
 * beat (where I am, my pointer, what I hold or type) straight to the others. Nothing is written to D1; a closed tab simply leaves.
 * Pages reaches it through the PRESENCE binding (functions/api/cowork/presence-ws.ts), which checks the sign-in and the membership
 * first and tells the room who the person is. Uses the hibernation API, so an idle team costs nothing.
 */
interface Who { id: string; label: string; role: string }
interface Beat { view: string; item: string; node: string; typing: boolean; x: number | null; y: number | null; nx: number | null; ny: number | null; act: string }
interface Attach extends Who { beat: Beat | null; at: number }

const VIEWS = ['home', 'posts', 'ideas', 'map', 'tasks', 'plan', 'clients', 'library', 'insights', 'experiments', 'team'];
const UUIDISH = /^[0-9a-f-]{36}$/;
const num = (v: unknown, lim = 20000): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim ? Math.round(v) : null);

/** a beat from a browser, cleaned; a viewer or analyst never holds or types */
export function cleanBeat(b: Record<string, unknown>, role: string): Beat {
  const can = role !== 'viewer' && role !== 'analyst';
  const id = (v: unknown): string => (typeof v === 'string' && UUIDISH.test(v) ? v : '');
  const node = can ? id(b.node) : '';
  return {
    view: typeof b.view === 'string' && VIEWS.includes(b.view) ? b.view : '',
    item: id(b.item), node, typing: can && b.typing === true,
    x: num(b.x), y: num(b.y), nx: node ? num(b.nx) : null, ny: node ? num(b.ny) : null,
    act: typeof b.act === 'string' ? b.act.slice(0, 80) : '',
  };
}

export class PresenceRoom {
  constructor(private state: DurableObjectState) {}

  private peers(except?: WebSocket): (Who & Beat)[] {
    const out: (Who & Beat)[] = [];
    for (const ws of this.state.getWebSockets()) {
      if (ws === except) continue;
      const a = ws.deserializeAttachment() as Attach | null;
      if (a && a.beat) out.push({ id: a.id, label: a.label, role: a.role, ...a.beat });
    }
    return out;
  }
  private send(ws: WebSocket, msg: unknown): void { try { ws.send(JSON.stringify(msg)); } catch { /* gone */ } }
  private broadcast(msg: unknown, except?: WebSocket, exceptUser?: string): void {
    const s = JSON.stringify(msg);
    for (const ws of this.state.getWebSockets()) {
      if (ws === except) continue;
      if (exceptUser) { const a = ws.deserializeAttachment() as Attach | null; if (a && a.id === exceptUser) continue; }
      try { ws.send(s); } catch { /* gone */ }
    }
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const u = new URL(request.url);
    const who: Who = { id: u.searchParams.get('u') ?? '', label: (u.searchParams.get('label') ?? '').slice(0, 120), role: u.searchParams.get('role') ?? 'viewer' };
    if (!who.id) return new Response('Who?', { status: 400 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ ...who, beat: null, at: Date.now() } satisfies Attach);
    this.send(server, { type: 'peers', peers: this.peers(server).filter((p) => p.id !== who.id) });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > 2048) return;
    let m: Record<string, unknown>;
    try { m = JSON.parse(raw) as Record<string, unknown>; } catch { return; }
    const a = ws.deserializeAttachment() as Attach | null;
    if (!a) return;
    if (m.type === 'beat') {
      const beat = cleanBeat(m, a.role);
      ws.serializeAttachment({ ...a, beat, at: Date.now() } satisfies Attach);
      this.broadcast({ type: 'peer', peer: { id: a.id, label: a.label, role: a.role, ...beat } }, ws, a.id);
    } else if (m.type === 'changed') {
      this.broadcast({ type: 'changed', by: a.id }, ws, a.id);   // somebody saved: the others reload their board now, not at the next poll
    } else if (m.type === 'ping') {
      this.send(ws, { type: 'pong' });
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> { this.left(ws); }
  async webSocketError(ws: WebSocket): Promise<void> { this.left(ws); }
  private left(ws: WebSocket): void {
    const a = ws.deserializeAttachment() as Attach | null;
    if (!a) return;
    const still = this.state.getWebSockets().some((o) => o !== ws && (o.deserializeAttachment() as Attach | null)?.id === a.id);   // another tab of the same person is still open
    if (!still) this.broadcast({ type: 'leave', id: a.id }, ws);
  }
}
