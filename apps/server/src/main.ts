import { DEFAULT_MATCH_CONFIG } from "@republica/config";
import { consoleLogger, Metrics, type LogLevel } from "./observability";
import { CorruptStateError } from "./postgres";
import { createGameServer } from "./server";
import { storageFromEnv } from "./storage";

const logger = consoleLogger((process.env["LOG_LEVEL"] as LogLevel | undefined) ?? "info");
const port = Number(process.env["PORT"] ?? 3001);

// Só para desenvolvimento e testes com amigos: acelera o calendário
// (ex.: REPUBLICA_SECONDS_PER_MONTH=30). O padrão do jogo é 120.
const secondsPerMonth = Number(process.env["REPUBLICA_SECONDS_PER_MONTH"] ?? DEFAULT_MATCH_CONFIG.realSecondsPerMonth);
if (!(secondsPerMonth > 0)) throw new Error("REPUBLICA_SECONDS_PER_MONTH deve ser um número positivo");

const storage = await storageFromEnv();
if (storage.kind === "memory") {
  logger.log("warn", "storage.memory", { note: "sem DATABASE_URL: as partidas se perdem ao reiniciar" });
}

const server = createGameServer({
  repo: storage.repo,
  config: { ...DEFAULT_MATCH_CONFIG, realSecondsPerMonth: secondsPerMonth },
  logger,
  metrics: new Metrics(),
  ...(process.env["METRICS_TOKEN"] ? { metricsToken: process.env["METRICS_TOKEN"] } : {}),
  ...(process.env["CORS_ORIGIN"] ? { corsOrigin: process.env["CORS_ORIGIN"].split(",") } : {}),
});

try {
  await server.restore();
} catch (e) {
  // Estado que não bate com o log: recusar a subir é melhor do que simular em cima de dados errados.
  if (e instanceof CorruptStateError) logger.log("error", "storage.corrupt", { error: e.message });
  else logger.log("error", "restore.failed", { error: e instanceof Error ? e.name : "unknown" });
  process.exit(1);
}
await server.listen(port);
logger.log("info", "server.listening", { port, secondsPerMonth, storage: storage.kind });
console.log(`República: servidor ouvindo na porta ${port} (${secondsPerMonth}s reais por mês do jogo, armazenamento: ${storage.kind})`);

let stopping = false;
async function stop(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.log("info", "server.stopping", { signal });
  try {
    await server.shutdown();
    process.exit(0);
  } catch (e) {
    logger.log("error", "shutdown.failed", { error: e instanceof Error ? e.name : "unknown" });
    process.exit(1);
  }
}
process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
process.on("unhandledRejection", (reason) => logger.log("error", "unhandled_rejection", { error: reason instanceof Error ? reason.name : "unknown" }));
