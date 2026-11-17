import type { MatchConfig } from "@republica/config";
import type { MatchState } from "@republica/engine";

export interface ParticipantRecord {
  id: string;
  displayName: string;
  /** SHA-256 do token de reconexão; o token em si nunca é guardado. */
  tokenHash: string;
  tokenExpiresAt: number;
  /** Vaga preenchida por bot: ninguém se conecta por ela; o agente virtual joga desde o início. */
  bot?: boolean;
  /** Partido escolhido no lobby. */
  partyId?: string | null;
}

/** Partido criado no lobby (sigla fictícia e lado). */
export interface LobbyParty {
  id: string;
  sigla: string;
  opposition: boolean;
}

export interface RoomRecord {
  code: string;
  ownerParticipantId: string;
  status: "LOBBY" | "ACTIVE" | "ENDED";
  config: MatchConfig;
  participants: ParticipantRecord[];
  match: MatchState | null;
  /** Partidos do lobby (ausente em salas antigas). */
  parties?: LobbyParty[];
}

/**
 * Resposta ao questionário de playtest. Fica fora da sala: sobrevive à limpeza de salas antigas
 * para o relatório poder ler depois. Uma por participante e partida (reenviar substitui).
 */
export interface FeedbackRecord {
  roomCode: string;
  matchId: string;
  participantId: string;
  displayName: string;
  /** Cargo no momento da resposta, ou null. */
  office: string | null;
  /** Mês de jogo em que respondeu (a partida pode não ter terminado). */
  gameMonth: number;
  answers: Record<string, number>;
  comment: string;
  submittedAt: number;
}

export interface RoomRepository {
  save(room: RoomRecord): Promise<void>;
  saveFeedback(feedback: FeedbackRecord): Promise<void>;
  readFeedback(): Promise<FeedbackRecord[]>;
  /** Carrega tudo no início do processo e assume as salas (exclusividade). */
  loadAll(): Promise<RoomRecord[]>;
  /** Leitura sem assumir salas: backup e inspeção. */
  readAll(): Promise<RoomRecord[]>;
  remove(code: string): Promise<void>;
  close?(): Promise<void>;
}

/**
 * Repositório em memória. Serializa para JSON ao salvar: garante que o estado
 * é serializável (como será em JSONB) e isola o registro salvo de mutações.
 * A troca por PostgreSQL implementa a mesma interface.
 */
export class InMemoryRoomRepository implements RoomRepository {
  private readonly store = new Map<string, string>();

  async save(room: RoomRecord): Promise<void> {
    this.store.set(room.code, JSON.stringify(room));
  }

  async loadAll(): Promise<RoomRecord[]> {
    return this.readAll();
  }

  async readAll(): Promise<RoomRecord[]> {
    return [...this.store.values()].map((json) => JSON.parse(json) as RoomRecord);
  }

  async remove(code: string): Promise<void> {
    this.store.delete(code);
  }

  private readonly feedback = new Map<string, string>();

  async saveFeedback(f: FeedbackRecord): Promise<void> {
    this.feedback.set(`${f.roomCode}:${f.matchId}:${f.participantId}`, JSON.stringify(f));
  }

  async readFeedback(): Promise<FeedbackRecord[]> {
    return [...this.feedback.values()].map((json) => JSON.parse(json) as FeedbackRecord).sort((a, b) => a.submittedAt - b.submittedAt);
  }
}
