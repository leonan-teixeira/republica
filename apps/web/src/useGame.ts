import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import type { CommandResult, PartyView } from "@republica/contracts";
import {
  gameReducer,
  initialGame,
  type GameClockMessage,
  type GameSnapshotMessage,
  type GameUpdateMessage,
} from "./lib/gameState";

export interface RoomView {
  code: string;
  status: "LOBBY" | "ACTIVE" | "ENDED";
  ownerParticipantId: string;
  minHumans: number;
  maxHumans: number;
  participants: { id: string; displayName: string; connected: boolean; bot?: boolean; partyId?: string | null }[];
  parties?: PartyView[];
}

export interface ChatMessage {
  id: number;
  participantId: string;
  displayName: string;
  text: string;
  sentAt: number;
}
const CHAT_LIMIT = 100;

interface Session {
  code: string;
  participantId: string;
  reconnectToken: string;
}

type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: { code: string; message: string } };
type JoinAck = Ack<{ code: string; participantId: string; reconnectToken?: string; room: RoomView }>;

const SERVER_URL: string =
  (import.meta.env["VITE_SERVER_URL"] as string | undefined) ?? `http://${window.location.hostname}:3001`;
const STORAGE_KEY = "republica.session";

// sessionStorage: cada aba é um jogador, o que facilita testar com várias abas.
function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}
function saveSession(s: Session | null) {
  try {
    if (s) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* sem armazenamento: o jogo funciona, só não reconecta sozinho após recarregar */
  }
}

export function useGame() {
  const [game, dispatch] = useReducer(gameReducer, initialGame);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [connection, setConnection] = useState<"connecting" | "online" | "offline">("connecting");
  const [error, setError] = useState<string | null>(null);
  // O aviso de erro aparece flutuando perto de onde a pessoa está; some sozinho depois de um tempo.
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 8000);
    return () => clearTimeout(t);
  }, [error]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const socketRef = useRef<Socket | null>(null);
  const sessionRef = useRef<Session | null>(null);

  const adopt = useCallback((s: Session | null) => {
    sessionRef.current = s;
    setSession(s);
    saveSession(s);
  }, []);

  useEffect(() => {
    const socket = io(SERVER_URL, { transports: ["websocket"] });
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnection("online");
      const stored = sessionRef.current ?? loadSession();
      if (!stored) return;
      void socket
        .emitWithAck("room.join", { code: stored.code, reconnectToken: stored.reconnectToken })
        .then((r: JoinAck) => {
          if (r.ok) {
            adopt(stored);
            setRoom(r.room);
          } else {
            adopt(null);
            setRoom(null);
            dispatch({ type: "reset" });
          }
        });
    });
    socket.on("disconnect", () => setConnection("offline"));
    socket.on("connect_error", () => setConnection("offline"));

    socket.on("room.snapshot", (r: RoomView) => setRoom(r));
    socket.on("game.snapshot", (message: GameSnapshotMessage) => dispatch({ type: "snapshot", message, now: performance.now() }));
    socket.on("game.update", (message: GameUpdateMessage) => dispatch({ type: "update", message }));
    // O servidor reenvia o histórico a cada entrada; deduplicar por id evita repetição.
    socket.on("chat.history", (history: ChatMessage[]) => setChat(history.slice(-CHAT_LIMIT)));
    socket.on("chat.message", (m: ChatMessage) =>
      setChat((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m].slice(-CHAT_LIMIT))),
    );
    socket.on("game.clock", (message: GameClockMessage) => dispatch({ type: "clock", message, now: performance.now() }));

    return () => {
      socket.close();
    };
  }, [adopt]);

  useEffect(() => {
    if (game.needsResync) void socketRef.current?.emitWithAck("game.resync", {});
  }, [game.needsResync]);

  const enter = useCallback(
    async (event: "room.create" | "room.join", payload: object): Promise<boolean> => {
      setError(null);
      const socket = socketRef.current;
      if (!socket) return false;
      try {
        const r = (await socket.timeout(5000).emitWithAck(event, payload)) as JoinAck;
        if (!r.ok) {
          setError(r.error.message);
          return false;
        }
        if (r.reconnectToken) adopt({ code: r.code, participantId: r.participantId, reconnectToken: r.reconnectToken });
        setRoom(r.room);
        return true;
      } catch {
        setError("Sem resposta do servidor. Tente novamente.");
        return false;
      }
    },
    [adopt],
  );

  const createRoom = useCallback((displayName: string) => enter("room.create", { displayName }), [enter]);
  const joinRoom = useCallback(
    (code: string, displayName: string) => enter("room.join", { code: code.trim().toUpperCase(), displayName }),
    [enter],
  );

  /** Ações do lobby que só respondem ok/erro. */
  const roomAction = useCallback(async (event: string, payload: object = {}) => {
    setError(null);
    try {
      const r = (await socketRef.current?.timeout(5000).emitWithAck(event, payload)) as Ack | undefined;
      if (r && !r.ok) setError(r.error.message);
    } catch {
      setError("Sem resposta do servidor. Tente novamente.");
    }
  }, []);
  const startMatch = useCallback(() => roomAction("room.start"), [roomAction]);
  const addBot = useCallback(() => roomAction("room.addBot"), [roomAction]);
  const removeBot = useCallback((participantId: string) => roomAction("room.removeBot", { participantId }), [roomAction]);
  const createParty = useCallback((sigla: string, opposition: boolean) => roomAction("party.create", { sigla, opposition }), [roomAction]);
  const joinParty = useCallback((partyId: string) => roomAction("party.join", { partyId }), [roomAction]);
  const leaveParty = useCallback(() => roomAction("party.leave"), [roomAction]);

  const sendCommand = useCallback(
    async (type: string, payload: unknown): Promise<CommandResult | null> => {
      setError(null);
      if (!game.matchId) return null;
      try {
        const r = (await socketRef.current
          ?.timeout(5000)
          .emitWithAck("game.command", { commandId: crypto.randomUUID(), matchId: game.matchId, type, payload })) as
          | CommandResult
          | undefined;
        if (r && !r.accepted && r.error) setError(r.error.message);
        return r ?? null;
      } catch {
        setError("Sem resposta do servidor. Tente novamente.");
        return null;
      }
    },
    [game.matchId],
  );

  const sendChat = useCallback(async (text: string): Promise<boolean> => {
    try {
      const r = (await socketRef.current?.timeout(5000).emitWithAck("chat.send", { text })) as Ack | undefined;
      if (r && !r.ok) {
        setError(r.error.message);
        return false;
      }
      return true;
    } catch {
      setError("Sem resposta do servidor. Tente novamente.");
      return false;
    }
  }, []);

  const leave = useCallback(() => {
    setChat([]);
    adopt(null);
    setRoom(null);
    dispatch({ type: "reset" });
    socketRef.current?.disconnect().connect();
  }, [adopt]);

  /** Questionário de playtest: ack simples, fora do estado do jogo. */
  const submitFeedback = useCallback(async (answers: Record<string, number>, comment: string): Promise<boolean> => {
    setError(null);
    try {
      const r = (await socketRef.current?.timeout(5000).emitWithAck("feedback.submit", { answers, comment })) as Ack | undefined;
      if (r && !r.ok) {
        setError(r.error.message);
        return false;
      }
      return r !== undefined;
    } catch {
      setError("Sem resposta do servidor. Tente novamente.");
      return false;
    }
  }, []);
  const loadFeedback = useCallback(async (): Promise<{ answers: Record<string, number>; comment: string } | null> => {
    try {
      const r = (await socketRef.current?.timeout(5000).emitWithAck("feedback.get", {})) as
        | { ok: true; feedback: { answers: Record<string, number>; comment: string } | null }
        | { ok: false }
        | undefined;
      return r && r.ok ? r.feedback : null;
    } catch {
      return null;
    }
  }, []);

  const dismissError = useCallback(() => setError(null), []);
  return { game, room, session, connection, error, dismissError, createRoom, joinRoom, startMatch, addBot, removeBot, createParty, joinParty, leaveParty, sendCommand, chat, sendChat, leave, submitFeedback, loadFeedback };
}
