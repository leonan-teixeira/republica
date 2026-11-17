import { PostgresRoomRepository, type PgPoolLike } from "./postgres";
import { InMemoryRoomRepository, type RoomRepository } from "./repository";

export interface Storage {
  repo: RoomRepository;
  kind: "postgres" | "memory";
}

/**
 * Escolhe o armazenamento pelo ambiente. Com DATABASE_URL usa PostgreSQL (e cria as tabelas);
 * sem ela, usa memória, e tudo se perde ao reiniciar. `pg` só é carregado quando necessário.
 */
export async function storageFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<Storage> {
  const url = env["DATABASE_URL"];
  if (!url) return { repo: new InMemoryRoomRepository(), kind: "memory" };
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: Number(env["PGPOOL_MAX"] ?? 5) });
  const repo = new PostgresRoomRepository(pool as unknown as PgPoolLike);
  await repo.migrate();
  return { repo, kind: "postgres" };
}
