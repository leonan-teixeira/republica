import { useMemo } from "react";
import type { GameEvent, Office } from "@republica/contracts";
import { agendaKindLabel, buildAgenda } from "../lib/agenda";
import { describeGameTime } from "../lib/calendar";
import { OFFICE_INFO } from "../lib/selectors";
import type { WorldView } from "../lib/world";

interface Props {
  events: readonly GameEvent[];
  world: WorldView;
  office: Office | null;
  participantId: string;
  gameTimeMs: number;
  nameOf: (id: string) => string;
}

export function Agenda({ events, world, office, participantId, gameTimeMs, nameOf }: Props) {
  const items = useMemo(() => buildAgenda(events, world, office, participantId, nameOf), [events, world, office, participantId]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = items.slice(0, 8);

  return (
    <section className="card agenda">
      <h2>Agenda</h2>
      {office && <p className="muted small">{OFFICE_INFO[office].summary}</p>}
      {shown.length === 0 ? (
        <p className="muted small">Nada pede você agora. O tempo segue para todos ao mesmo tempo.</p>
      ) : (
        <ul className="plain agenda-list">
          {shown.map((i) => {
            const left = i.dueAtGameTimeMs !== null ? i.dueAtGameTimeMs - gameTimeMs : null;
            const urgent = left !== null && left < 30 * 24 * 60 * 60 * 1000 && i.needsAction;
            return (
              <li key={i.key} className={i.needsAction ? "needs-action" : undefined}>
                <div>
                  <span className="tag">{agendaKindLabel(i.kind)}</span> <strong>{i.title}</strong>
                  <p className="muted small">{i.detail}</p>
                </div>
                <span className={`small ${urgent ? "warn" : "muted"}`}>{i.dueAtGameTimeMs !== null ? `até ${describeGameTime(i.dueAtGameTimeMs).label}` : ""}</span>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > shown.length && <p className="muted small">E mais {items.length - shown.length} item(ns).</p>}
    </section>
  );
}
