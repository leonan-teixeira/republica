import type { GameEvent } from "@republica/contracts";
import type { CommandReceipt, MatchState } from "@republica/engine";
import type { FeedbackRecord, RoomRecord, RoomRepository } from "./repository";

/** O mínimo que o repositório usa de `pg`, para testar com pg-mem e usar `pg.Pool` de verdade. */
export interface PgClientLike {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  release(): void;
}
export interface PgPoolLike {
  query(text: string, params?: unknown[]): Promise<{ rows: any[]; rowCount: number | null }>;
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
}

/** Outro processo assumiu esta sala: gravar agora poderia sobrescrever o estado dele (fencing). */
export class FencedOutError extends Error {
  constructor(readonly roomCode: string) {
    super(`a sala ${roomCode} foi assumida por outro processo`);
  }
}

/** O log de eventos e o snapshot não representam a mesma versão: recusar em vez de adivinhar. */
export class CorruptStateError extends Error {}

/**
 * Esquema (04-DADOS-E-CONTRATOS, seção 2). O snapshot canônico fica em `matches.state_json`,
 * sem o histórico: eventos e recibos vão para tabelas próprias, só de inserção.
 */
export const SCHEMA_SQL = [
  `create table if not exists rooms (
    code text primary key,
    owner_participant_id text not null,
    status text not null,
    config jsonb not null,
    fence bigint not null default 1,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  `create table if not exists participants (
    room_code text not null,
    id text not null,
    display_name text not null,
    token_hash text not null,
    token_expires_at bigint not null,
    primary key (room_code, id)
  )`,
  // Acrescentada depois da primeira versão: bancos existentes ganham a coluna sem perder dados.
  `alter table participants add column if not exists is_bot boolean not null default false`,
  // Partidos do lobby (acrescentados depois): bancos existentes ganham as colunas sem perder dados.
  `alter table participants add column if not exists party_id text`,
  `alter table rooms add column if not exists parties jsonb not null default '[]'::jsonb`,
  `create table if not exists matches (
    room_code text primary key,
    match_id text not null,
    state_version integer not null,
    game_time_ms bigint not null,
    paused boolean not null,
    rng_position bigint not null,
    state_json jsonb not null,
    updated_at timestamptz not null default now()
  )`,
  `create table if not exists game_events (
    match_id text not null,
    sequence bigint not null,
    game_time_ms bigint not null,
    type text not null,
    visibility text not null,
    audience_ids jsonb not null,
    payload jsonb,
    created_at timestamptz not null default now(),
    primary key (match_id, sequence)
  )`,
  `create table if not exists command_receipts (
    match_id text not null,
    actor_participant_id text not null,
    command_id text not null,
    payload_hash text not null,
    result jsonb not null,
    created_at timestamptz not null default now(),
    primary key (match_id, actor_participant_id, command_id)
  )`,
  // Questionário de playtest: não é apagado junto com a sala.
  `create table if not exists feedback (
    room_code text not null,
    match_id text not null,
    participant_id text not null,
    display_name text not null,
    office text,
    game_month real not null,
    answers jsonb not null,
    comment text not null,
    submitted_at bigint not null,
    primary key (room_code, match_id, participant_id)
  )`,
];

const json = (v: unknown): string => JSON.stringify(v ?? null);
const isUniqueViolation = (e: unknown): boolean => {
  const x = e as { code?: string; message?: string };
  return x?.code === "23505" || /duplicate key|unique constraint|already exists/i.test(x?.message ?? "");
};
const num = (v: unknown): number => Number(v);

/**
 * Repositório PostgreSQL. Cada `save` é uma transação: sala, participantes, snapshot, eventos novos
 * e recibos novos mudam juntos ou não mudam. Eventos e recibos nunca são reescritos (histórico
 * imutável). `fence` impede dois processos de simular a mesma sala.
 */
export class PostgresRoomRepository implements RoomRepository {
  /** Ficha de exclusividade por sala, obtida em `loadAll` ou ao criar a sala. */
  private readonly fences = new Map<string, number>();
  /** Última sequência de evento já gravada, por partida. */
  private readonly savedSequence = new Map<string, number>();
  private readonly savedReceipts = new Map<string, Set<string>>();

  constructor(private readonly pool: PgPoolLike) {}

  async migrate(): Promise<void> {
    for (const sql of SCHEMA_SQL) await this.pool.query(sql);
  }

  async save(room: RoomRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      await this.writeRoom(client, room);
      await client.query("commit");
      this.commitCounters();
    } catch (e) {
      this.pending = null;
      this.pendingFence = null;
      try {
        await client.query("rollback");
      } catch {
        /* a conexão pode ter caído: o erro original é o que importa */
      }
      throw e;
    } finally {
      client.release();
    }
  }

  private async writeRoom(c: PgClientLike, room: RoomRecord): Promise<void> {
    const fence = this.fences.get(room.code);
    if (fence === undefined) {
      // Sala nova: se o código já existe, outro processo a criou antes (violação de chave única, 23505).
      try {
        await c.query(`insert into rooms (code, owner_participant_id, status, config, fence, parties) values ($1, $2, $3, $4::jsonb, 1, $5::jsonb)`, [
          room.code,
          room.ownerParticipantId,
          room.status,
          json(room.config),
          json(room.parties ?? []),
        ]);
      } catch (e) {
        if (isUniqueViolation(e)) throw new FencedOutError(room.code);
        throw e;
      }
      this.pendingFence = { code: room.code, fence: 1 };
    } else {
      const updated = await c.query(
        `update rooms set owner_participant_id = $2, status = $3, config = $4::jsonb, parties = $6::jsonb, updated_at = now() where code = $1 and fence = $5 returning code`,
        [room.code, room.ownerParticipantId, room.status, json(room.config), fence, json(room.parties ?? [])],
      );
      if (updated.rows.length === 0) throw new FencedOutError(room.code);
    }

    await c.query(`delete from participants where room_code = $1`, [room.code]);
    for (const p of room.participants) {
      await c.query(
        `insert into participants (room_code, id, display_name, token_hash, token_expires_at, is_bot, party_id) values ($1, $2, $3, $4, $5, $6, $7)`,
        [room.code, p.id, p.displayName, p.tokenHash, p.tokenExpiresAt, p.bot === true, p.partyId ?? null],
      );
    }

    const m = room.match;
    if (!m) {
      this.pending = null;
      return;
    }
    // Snapshot sem histórico: eventos e recibos têm tabelas próprias.
    const snapshot = { ...m, events: [], receipts: {} };
    await c.query(
      `insert into matches (room_code, match_id, state_version, game_time_ms, paused, rng_position, state_json)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb)
       on conflict (room_code) do update set match_id = $2, state_version = $3, game_time_ms = $4, paused = $5, rng_position = $6, state_json = $7::jsonb, updated_at = now()`,
      [room.code, m.matchId, m.version, m.clock.gameTimeMs, m.clock.paused, m.rng.position, json(snapshot)],
    );

    const from = this.savedSequence.get(m.matchId) ?? 0;
    for (const e of m.events) {
      if (e.sequence <= from) continue;
      await c.query(
        `insert into game_events (match_id, sequence, game_time_ms, type, visibility, audience_ids, payload) values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb) on conflict (match_id, sequence) do nothing`,
        [m.matchId, e.sequence, e.gameTimeMs, e.type, e.visibility, json(e.audienceIds), json(e.payload)],
      );
    }
    const known = this.savedReceipts.get(m.matchId) ?? new Set<string>();
    const fresh: string[] = [];
    for (const [key, r] of Object.entries(m.receipts)) {
      if (known.has(key)) continue;
      const split = key.indexOf(":");
      await c.query(
        `insert into command_receipts (match_id, actor_participant_id, command_id, payload_hash, result) values ($1, $2, $3, $4, $5::jsonb) on conflict (match_id, actor_participant_id, command_id) do nothing`,
        [m.matchId, key.slice(0, split), key.slice(split + 1), r.payloadHash, json(r.result)],
      );
      fresh.push(key);
    }
    // Só depois do commit os contadores em memória avançam: a transação pode falhar.
    this.pending = { matchId: m.matchId, sequence: m.nextEventSequence - 1, receipts: fresh };
  }

  /** Marca como gravado o que a transação acabou de confirmar. */
  private pending: { matchId: string; sequence: number; receipts: string[] } | null = null;
  private pendingFence: { code: string; fence: number } | null = null;
  private commitCounters(): void {
    if (this.pendingFence) {
      this.fences.set(this.pendingFence.code, this.pendingFence.fence);
      this.pendingFence = null;
    }
    if (!this.pending) return;
    const { matchId, sequence, receipts } = this.pending;
    this.savedSequence.set(matchId, Math.max(this.savedSequence.get(matchId) ?? 0, sequence));
    const set = this.savedReceipts.get(matchId) ?? new Set<string>();
    for (const k of receipts) set.add(k);
    this.savedReceipts.set(matchId, set);
    this.pending = null;
  }

  /** Carrega tudo e assume as salas (nova ficha), de modo que um processo antigo passa a ser recusado. */
  async loadAll(): Promise<RoomRecord[]> {
    const taken = await this.pool.query(`update rooms set fence = fence + 1 returning code, fence`);
    for (const r of taken.rows) this.fences.set(r.code, num(r.fence));
    return this.readAll();
  }

  /** Leitura sem assumir salas: serve a backup e inspeção. */
  async readAll(): Promise<RoomRecord[]> {
    const rooms = await this.pool.query(`select code, owner_participant_id, status, config, parties from rooms order by code`);
    const out: RoomRecord[] = [];
    for (const r of rooms.rows) {
      const participants = await this.pool.query(
        `select id, display_name, token_hash, token_expires_at, is_bot, party_id from participants where room_code = $1 order by id`,
        [r.code],
      );
      const matchRow = await this.pool.query(`select match_id, state_json from matches where room_code = $1`, [r.code]);
      let match: MatchState | null = null;
      const row = matchRow.rows[0];
      if (row) {
        const snapshot = (typeof row.state_json === "string" ? JSON.parse(row.state_json) : row.state_json) as MatchState;
        const eventRows = await this.pool.query(
          `select sequence, game_time_ms, type, visibility, audience_ids, payload from game_events where match_id = $1 order by sequence`,
          [row.match_id],
        );
        const events: GameEvent[] = eventRows.rows.map((e) => ({
          id: `${row.match_id}:${num(e.sequence)}`,
          matchId: row.match_id,
          sequence: num(e.sequence),
          gameTimeMs: num(e.game_time_ms),
          type: e.type,
          visibility: e.visibility,
          audienceIds: (typeof e.audience_ids === "string" ? JSON.parse(e.audience_ids) : e.audience_ids) ?? [],
          payload: typeof e.payload === "string" ? JSON.parse(e.payload) : e.payload,
        }));
        const receiptRows = await this.pool.query(`select actor_participant_id, command_id, payload_hash, result from command_receipts where match_id = $1`, [row.match_id]);
        const receipts: Record<string, CommandReceipt> = {};
        for (const rr of receiptRows.rows) {
          receipts[`${rr.actor_participant_id}:${rr.command_id}`] = {
            payloadHash: rr.payload_hash,
            result: typeof rr.result === "string" ? JSON.parse(rr.result) : rr.result,
          };
        }
        // Snapshot e log precisam representar a mesma versão.
        const last = events.at(-1)?.sequence ?? 0;
        if (snapshot.nextEventSequence !== last + 1) {
          throw new CorruptStateError(`sala ${r.code}: snapshot espera o evento ${snapshot.nextEventSequence}, mas o log termina em ${last}`);
        }
        match = { ...snapshot, events, receipts };
        this.savedSequence.set(row.match_id, last);
        this.savedReceipts.set(row.match_id, new Set(Object.keys(receipts)));
      }
      out.push({
        code: r.code,
        ownerParticipantId: r.owner_participant_id,
        status: r.status,
        config: typeof r.config === "string" ? JSON.parse(r.config) : r.config,
        participants: participants.rows.map((p) => ({
          id: p.id,
          displayName: p.display_name,
          tokenHash: p.token_hash,
          tokenExpiresAt: num(p.token_expires_at),
          ...(p.is_bot === true ? { bot: true } : {}),
          ...(p.party_id ? { partyId: p.party_id } : {}),
        })),
        match,
        ...(() => {
          const parties = (typeof r.parties === "string" ? JSON.parse(r.parties) : r.parties) ?? [];
          return parties.length > 0 ? { parties } : {};
        })(),
      });
    }
    return out;
  }

  async saveFeedback(f: FeedbackRecord): Promise<void> {
    await this.pool.query(
      `insert into feedback (room_code, match_id, participant_id, display_name, office, game_month, answers, comment, submitted_at)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
       on conflict (room_code, match_id, participant_id) do update set display_name = $4, office = $5, game_month = $6, answers = $7::jsonb, comment = $8, submitted_at = $9`,
      [f.roomCode, f.matchId, f.participantId, f.displayName, f.office, f.gameMonth, json(f.answers), f.comment, f.submittedAt],
    );
  }

  async readFeedback(): Promise<FeedbackRecord[]> {
    const rows = await this.pool.query(
      `select room_code, match_id, participant_id, display_name, office, game_month, answers, comment, submitted_at from feedback order by submitted_at`,
    );
    return rows.rows.map((r) => ({
      roomCode: r.room_code,
      matchId: r.match_id,
      participantId: r.participant_id,
      displayName: r.display_name,
      office: r.office ?? null,
      gameMonth: num(r.game_month),
      answers: typeof r.answers === "string" ? JSON.parse(r.answers) : r.answers,
      comment: r.comment,
      submittedAt: num(r.submitted_at),
    }));
  }

  async remove(code: string): Promise<void> {
    const matchRows = await this.pool.query(`select match_id from matches where room_code = $1`, [code]);
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      for (const m of matchRows.rows) {
        await client.query(`delete from game_events where match_id = $1`, [m.match_id]);
        await client.query(`delete from command_receipts where match_id = $1`, [m.match_id]);
      }
      await client.query(`delete from matches where room_code = $1`, [code]);
      await client.query(`delete from participants where room_code = $1`, [code]);
      await client.query(`delete from rooms where code = $1`, [code]);
      await client.query("commit");
    } catch (e) {
      await client.query("rollback").catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
    this.fences.delete(code);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

}
