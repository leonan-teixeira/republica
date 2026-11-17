import { chmod, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { FeedbackRecord, RoomRecord, RoomRepository } from "./repository";
import { storageFromEnv } from "./storage";

export interface Backup {
  format: "republica-backup";
  version: 1;
  exportedAt: string;
  rooms: RoomRecord[];
  /** Questionários de playtest (ausente em backups antigos). */
  feedback?: FeedbackRecord[];
}

/**
 * Exporta todas as salas num arquivo único (JSON). O arquivo traz sementes, estado privado e hashes
 * de token: trate-o como segredo. Para backup físico do PostgreSQL, use também `pg_dump`.
 */
export async function exportBackup(repo: RoomRepository, now: () => Date = () => new Date()): Promise<Backup> {
  return { format: "republica-backup", version: 1, exportedAt: now().toISOString(), rooms: await repo.readAll(), feedback: await repo.readFeedback() };
}

export function parseBackup(text: string): Backup {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("arquivo de backup não é JSON válido");
  }
  const b = data as Partial<Backup>;
  if (b?.format !== "republica-backup" || b.version !== 1 || !Array.isArray(b.rooms)) {
    throw new Error("arquivo não é um backup do República (formato ou versão desconhecidos)");
  }
  for (const r of b.rooms) {
    if (typeof r?.code !== "string" || !Array.isArray(r.participants)) throw new Error("backup com sala malformada");
    if (r.match && r.match.nextEventSequence !== (r.match.events.at(-1)?.sequence ?? 0) + 1) {
      throw new Error(`backup da sala ${r.code} está inconsistente: o log de eventos não bate com o snapshot`);
    }
  }
  return b as Backup;
}

/** Restaura num banco vazio. Nunca sobrescreve uma sala que já existe. */
export async function importBackup(repo: RoomRepository, backup: Backup): Promise<number> {
  const existing = new Set((await repo.readAll()).map((r) => r.code));
  const clash = backup.rooms.filter((r) => existing.has(r.code)).map((r) => r.code);
  if (clash.length > 0) throw new Error(`já existem salas com o mesmo código: ${clash.length}. Restaure num banco vazio.`);
  for (const room of backup.rooms) await repo.save(room);
  for (const f of backup.feedback ?? []) await repo.saveFeedback(f);
  return backup.rooms.length;
}

async function cli(): Promise<void> {
  const [cmd, file] = process.argv.slice(2);
  if ((cmd !== "export" && cmd !== "import") || !file) {
    console.error("uso: backup export <arquivo.json> | backup import <arquivo.json>   (requer DATABASE_URL)");
    process.exit(2);
  }
  const storage = await storageFromEnv();
  if (storage.kind !== "postgres") {
    console.error("DATABASE_URL não definida: não há o que salvar nem restaurar.");
    process.exit(2);
  }
  try {
    if (cmd === "export") {
      const backup = await exportBackup(storage.repo);
      await writeFile(file, JSON.stringify(backup), { mode: 0o600 });
      await chmod(file, 0o600).catch(() => undefined);
      console.log(`${backup.rooms.length} sala(s) exportadas para ${file}. O arquivo contém segredos; guarde-o com cuidado.`);
    } else {
      const n = await importBackup(storage.repo, parseBackup(await readFile(file, "utf8")));
      console.log(`${n} sala(s) restauradas. Reinicie o servidor: as partidas voltam pausadas.`);
    }
  } finally {
    await storage.repo.close?.();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
