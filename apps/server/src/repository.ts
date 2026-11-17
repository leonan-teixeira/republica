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
}

export interface RoomRecord {
  code: string;
  ownerParticipantId: string;
  status: "LOBBY" | "ACTIVE" | "ENDED";
  config: MatchConfig;
  participants: ParticipantRecord[];
  match: MatchState | null;
}

export interface RoomRepository {
  save(room: RoomRecord): Promise<void>;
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
}
