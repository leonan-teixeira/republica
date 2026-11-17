import { REGION_IDS, REGION_LABELS } from "@republica/contracts";
import { describeGameTime } from "../lib/calendar";
import { formatCredits, type WorldView } from "../lib/world";

export function Regions({ world }: { world: WorldView }) {
  const crisisIn = (region: string) => world.crises.filter((c) => c.active && c.region === region);
  const active = world.projects.filter((p) => p.status === "ACTIVE");

  return (
    <section className="card">
      <h2>Brasil: serviços públicos</h2>
      <ul className="regions">
        {REGION_IDS.map((r) => {
          const value = world.regions[r];
          return (
            <li key={r}>
              <div className="region-head">
                <span>{REGION_LABELS[r]}</span>
                <strong>{value}</strong>
              </div>
              <div
                className="bar"
                role="meter"
                aria-label={`Serviços públicos em ${REGION_LABELS[r]}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={value}
              >
                <span style={{ width: `${value}%` }} />
              </div>
              {crisisIn(r).map((c) => (
                <p key={c.crisisId} className="warn small">
                  Crise em andamento: {c.title}
                </p>
              ))}
            </li>
          );
        })}
      </ul>

      <h3>Obras em andamento</h3>
      {active.length === 0 ? (
        <p className="muted small">Nenhuma obra em execução.</p>
      ) : (
        <ul className="plain">
          {active.map((p) => (
            <li key={p.projectId}>
              <strong>{p.title}</strong> · {REGION_LABELS[p.region]}
              <span className="muted small">
                {" "}
                · {formatCredits(p.costCents)} créditos · até {describeGameTime(p.completesAtGameTimeMs).label}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
