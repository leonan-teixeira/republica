import { newDb } from "pg-mem";
import type { PgPoolLike } from "../src/postgres";

/**
 * pg-mem não isola transações por conexão. Para testar a lógica de commit e rollback do repositório,
 * "begin" tira uma foto do banco e "rollback" a restaura. No PostgreSQL de verdade a atomicidade é do banco.
 */
export function newPool(): { pool: PgPoolLike; db: ReturnType<typeof newDb> } {
  const db = newDb();
  const { Pool } = db.adapters.createPg();
  const raw = new Pool() as unknown as PgPoolLike;
  let snapshot: { restore(): void } | null = null;
  const pool: PgPoolLike = {
    query: (t, p) => raw.query(t, p),
    end: () => raw.end(),
    connect: async () => {
      const c = await raw.connect();
      return {
        release: () => c.release(),
        query: async (t, p) => {
          if (t === "begin") {
            snapshot = db.backup();
            return { rows: [], rowCount: 0 };
          }
          if (t === "rollback") {
            snapshot?.restore();
            snapshot = null;
            return { rows: [], rowCount: 0 };
          }
          if (t === "commit") {
            snapshot = null;
            return { rows: [], rowCount: 0 };
          }
          return c.query(t, p);
        },
      };
    },
  };
  return { pool, db };
}
