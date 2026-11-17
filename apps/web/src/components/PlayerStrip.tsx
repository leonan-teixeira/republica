import { useEffect, useMemo, useRef, useState } from "react";
import type { GameEvent, Office } from "@republica/contracts";
import { activityOf, lastActivity, type Activity } from "../lib/activity";
import type { RoomView } from "../useGame";

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

export const SHORT_OFFICE: Record<Office, string> = {
  PRESIDENT: "Presidência",
  CHAMBER: "Câmara",
  SENATE: "Senado",
  COURT: "STF",
  ECONOMY: "Economia",
  PUBLIC_SERVICES: "Serviços",
  GOVERNOR_NORTE: "Gov. Norte",
  GOVERNOR_NORDESTE: "Gov. Nordeste",
  GOVERNOR_CENTRO_OESTE: "Gov. Centro-Oeste",
  GOVERNOR_SUDESTE: "Gov. Sudeste",
  GOVERNOR_SUL: "Gov. Sul",
};

const initials = (name: string) =>
  name
    .replace(/\(bot\)/i, "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

function ago(gameTimeMs: number, nowMs: number): string {
  const months = Math.floor((nowMs - gameTimeMs) / MONTH_MS);
  if (months <= 0) return "neste mês";
  return months === 1 ? "há 1 mês" : `há ${months} meses`;
}

interface Props {
  events: readonly GameEvent[];
  room: RoomView;
  participantId: string;
  officeOf: (id: string) => Office | null;
  gameTimeMs: number;
}

/** Faixa com todos os jogadores: cargo, partido, presença e a última ação pública. Pisca quando alguém age. */
export function PlayerStrip({ events, room, participantId, officeOf, gameTimeMs }: Props) {
  const presidentId = room.participants.find((p) => officeOf(p.id) === "PRESIDENT")?.id ?? null;
  const { last, recent } = useMemo(() => lastActivity(events, presidentId, gameTimeMs, MONTH_MS), [events, presidentId, gameTimeMs]);
  const flashing = useFlash(last);

  // Quem está mais ativo aparece primeiro; você sempre no começo.
  const people = [...room.participants].sort((a, b) => {
    if (a.id === participantId) return -1;
    if (b.id === participantId) return 1;
    return (last.get(b.id)?.sequence ?? 0) - (last.get(a.id)?.sequence ?? 0);
  });

  return (
    <section className="player-strip" aria-label="Jogadores">
      {people.map((p) => {
        const party = room.parties?.find((x) => x.id === p.partyId) ?? null;
        const office = officeOf(p.id);
        const act = last.get(p.id);
        const online = p.bot || p.connected;
        const side = party ? (party.opposition ? "opposition" : "governing") : "none";
        return (
          <article key={p.id} className={`player ${p.id === participantId ? "me" : ""} ${flashing.has(p.id) ? "flash" : ""}`}>
            <div className={`avatar side-${side}`} aria-hidden="true">
              {initials(p.displayName)}
              <span className={online ? "presence on" : "presence"} />
            </div>
            <div className="player-body">
              <p className="player-name">
                {p.id === participantId ? "Você" : p.displayName.replace(/ \(bot\)$/, "")}
                {p.bot && <span className="muted small"> · bot</span>}
              </p>
              <p className="player-meta small">
                {office ? SHORT_OFFICE[office] : "sem cargo"}
                {party && <span className={party.opposition ? "chip chip-opposition" : "chip chip-governing"}>{party.sigla}</span>}
                {(recent.get(p.id) ?? 0) > 1 && <span className="muted"> · {recent.get(p.id)} ações no mês</span>}
              </p>
              <p className="player-last small" title={act?.text}>
                {act ? (
                  <>
                    {act.text} <span className="muted">· {ago(act.gameTimeMs, gameTimeMs)}</span>
                  </>
                ) : (
                  <span className="muted">{online ? "ainda não agiu" : "desconectado"}</span>
                )}
              </p>
            </div>
          </article>
        );
      })}
    </section>
  );
}

/** Marca por ~2,5 s quem acabou de agir (ignora o histórico já carregado ao abrir a tela). */
function useFlash(last: Map<string, Activity>): Set<string> {
  const seen = useRef<Map<string, number> | null>(null);
  const [flashing, setFlashing] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (seen.current === null) {
      seen.current = new Map([...last].map(([id, a]) => [id, a.sequence]));
      return;
    }
    const fresh: string[] = [];
    for (const [id, a] of last) {
      if ((seen.current.get(id) ?? 0) < a.sequence) fresh.push(id);
      seen.current.set(id, a.sequence);
    }
    if (fresh.length === 0) return;
    setFlashing((s) => new Set([...s, ...fresh]));
    // Sem limpeza no efeito: novas ações não podem cancelar o fim do destaque anterior.
    setTimeout(() => setFlashing((s) => new Set([...s].filter((id) => !fresh.includes(id)))), 2500);
  }, [last]);
  return flashing;
}

/** Avisos curtos quando outro jogador age. Os mais novos em cima; somem sozinhos. */
export function LiveToasts({ events, room, participantId, officeOf }: Omit<Props, "gameTimeMs">) {
  const presidentId = room.participants.find((p) => officeOf(p.id) === "PRESIDENT")?.id ?? null;
  const lastSeq = useRef<number | null>(null);
  const [toasts, setToasts] = useState<(Activity & { name: string })[]>([]);

  useEffect(() => {
    const top = events.at(-1)?.sequence ?? 0;
    if (lastSeq.current === null) {
      lastSeq.current = top; // histórico ao abrir: não vira aviso
      return;
    }
    const fresh = events
      .filter((e) => e.sequence > (lastSeq.current ?? 0))
      .map((e) => activityOf(e, presidentId))
      .filter((a): a is Activity => !!a && a.actorId !== participantId);
    lastSeq.current = top;
    if (fresh.length === 0) return;
    const named = fresh.map((a) => ({ ...a, name: (room.participants.find((p) => p.id === a.actorId)?.displayName ?? "Alguém").replace(/ \(bot\)$/, "") }));
    setToasts((t) => [...named.reverse(), ...t].slice(0, 3));
    const ids = named.map((n) => n.sequence);
    setTimeout(() => setToasts((t) => t.filter((x) => !ids.includes(x.sequence))), 6000);
  }, [events]); // eslint-disable-line react-hooks/exhaustive-deps

  if (toasts.length === 0) return null;
  return (
    <div className="live-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <p key={t.sequence} className="live-toast">
          <strong>{t.name}</strong> {t.text}
        </p>
      ))}
    </div>
  );
}
