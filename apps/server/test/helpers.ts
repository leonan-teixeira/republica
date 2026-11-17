import { io as ioClient, type Socket } from "socket.io-client";
import { z } from "zod";
import { createGameServer, type GameServer, type GameServerOptions } from "../src/server";

export interface Clock {
  now: () => number;
  advance: (ms: number) => void;
}

export function fakeClock(start = 1_000): Clock {
  let t = start;
  return { now: () => t, advance: (ms) => void (t += ms) };
}

export interface TestClient {
  socket: Socket;
  emit: <T = any>(event: string, payload?: unknown) => Promise<T>;
  /** Todos os eventos recebidos por tipo. */
  received: Record<string, any[]>;
  waitFor: (event: string, predicate?: (p: any) => boolean, timeoutMs?: number) => Promise<any>;
  close: () => void;
}

export async function startServer(options: GameServerOptions = {}): Promise<{ server: GameServer; url: string }> {
  const server = createGameServer({ tickIntervalMs: 0, ...options });
  const port = await server.listen(0);
  return { server, url: `http://localhost:${port}` };
}

export function connect(url: string): Promise<TestClient> {
  const socket = ioClient(url, { transports: ["websocket"], forceNew: true, reconnection: false });
  const received: Record<string, any[]> = {};
  const waiters: { event: string; predicate: (p: any) => boolean; resolve: (p: any) => void }[] = [];

  for (const event of ["room.snapshot", "game.snapshot", "game.update", "game.clock", "chat.message", "chat.history"]) {
    socket.on(event, (payload: any) => {
      (received[event] ??= []).push(payload);
      for (const w of [...waiters]) {
        if (w.event === event && w.predicate(payload)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve(payload);
        }
      }
    });
  }

  const client: TestClient = {
    socket,
    received,
    emit: (event, payload) => socket.timeout(2_000).emitWithAck(event, payload),
    waitFor(event, predicate = () => true, timeoutMs = 2_000) {
      const past = (received[event] ?? []).find(predicate);
      if (past) return Promise.resolve(past);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timeout esperando ${event}`)), timeoutMs);
        waiters.push({
          event,
          predicate,
          resolve: (p) => {
            clearTimeout(timer);
            resolve(p);
          },
        });
      });
    },
    close: () => void socket.close(),
  };

  return new Promise((resolve, reject) => {
    socket.once("connect", () => resolve(client));
    socket.once("connect_error", reject);
  });
}

export const uuid = z.string().uuid();
let counter = 0;
export const cmdId = () => `cmd-${String(++counter).padStart(8, "0")}`;

/** Cria sala com `n` jogadores já conectados e (opcionalmente) inicia. */
export async function lobby(url: string, n: number, start = true) {
  const clients: TestClient[] = [];
  const sessions: { participantId: string; reconnectToken: string }[] = [];
  const host = await connect(url);
  const created = await host.emit("room.create", { displayName: "Anfitriã" });
  clients.push(host);
  sessions.push(created);
  for (let i = 1; i < n; i++) {
    const c = await connect(url);
    const joined = await c.emit("room.join", { code: created.code, displayName: `Jogador ${i + 1}` });
    clients.push(c);
    sessions.push(joined);
  }
  if (start) {
    const r = await host.emit("room.start");
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
  return { code: created.code as string, clients, sessions };
}
