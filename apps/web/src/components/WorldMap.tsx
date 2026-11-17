import { useMemo, useState } from "react";
import {
  INDICATORS,
  INDICATOR_LABELS,
  REGION_IDS,
  REGION_LABELS,
  type GameEvent,
  type RegionId,
} from "@republica/contracts";
import { describeGameTime } from "../lib/calendar";
import { rateIndicator, trendIsBetter, trendOf, TREND_ARROW } from "../lib/indicators";
import { REGION_SHAPES, serviceLevel, SERVICE_LEVEL_LABEL } from "../lib/map";
import { selectPopulation } from "../lib/population";
import { formatCredits, type WorldView } from "../lib/world";

interface Props {
  world: WorldView;
  events: readonly GameEvent[];
  participantId: string;
}

const fmt = (n: number): string => n.toFixed(1).replace(".", ",");

export function WorldMap({ world, events, participantId }: Props) {
  const pop = useMemo(() => selectPopulation(events), [events]);
  const [selected, setSelected] = useState<RegionId>("NORTE");

  const latest = pop.latest;
  const previous = pop.history.at(-2);
  const me = latest?.characters.find((c) => c.participantId === participantId);

  const activeCrises = (r: RegionId) => world.crises.filter((c) => c.active && c.region === r);
  const activeProjects = (r: RegionId) => world.projects.filter((p) => p.status === "ACTIVE" && p.region === r);

  const servicesAvg = REGION_IDS.reduce((s, r) => s + world.regions[r], 0) / REGION_IDS.length;
  const crises = activeCrises(selected);
  const projects = activeProjects(selected);
  const sat = latest?.conditions[selected];

  return (
    <section className="card map-card">
      <h2>Brasil: situação das regiões</h2>
      <div className="map-layout">
        <svg viewBox="0 0 100 100" className="map" role="group" aria-label="Mapa esquemático das cinco regiões. Selecione uma região para ver os detalhes.">
          {REGION_IDS.map((r) => {
            const shape = REGION_SHAPES[r];
            const value = world.regions[r];
            const level = serviceLevel(value);
            const cr = activeCrises(r).length;
            return (
              <g
                key={r}
                className={`region lvl-${level}${selected === r ? " selected" : ""}`}
                role="button"
                tabIndex={0}
                aria-pressed={selected === r}
                aria-label={`${REGION_LABELS[r]}: serviços públicos ${value}, ${SERVICE_LEVEL_LABEL[level]}${cr > 0 ? `, ${cr} crise(s)` : ""}`}
                onClick={() => setSelected(r)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelected(r);
                  }
                }}
              >
                <path d={shape.path} />
                <text x={shape.label[0]} y={shape.label[1] - 2} textAnchor="middle" className="map-name">
                  {REGION_LABELS[r]}
                </text>
                <text x={shape.label[0]} y={shape.label[1] + 5} textAnchor="middle" className="map-value">
                  {Math.round(value)}
                </text>
                {cr > 0 && (
                  <text x={shape.label[0] + 11} y={shape.label[1] - 8} className="map-alert" aria-hidden="true">
                    ⚠
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        <div className="map-detail" aria-live="polite">
          <h3>{REGION_LABELS[selected]}</h3>
          <p className="small">
            Serviços públicos: <strong>{Math.round(world.regions[selected])}</strong> ({SERVICE_LEVEL_LABEL[serviceLevel(world.regions[selected])]})
          </p>
          {sat !== undefined && (
            <p className="small">
              Satisfação (condições da região): <strong>{fmt(sat)}</strong>
            </p>
          )}
          {latest && (
            <p className="small">
              Emprego (nacional): <strong>{Math.round(latest.indicators.employment)}</strong>
            </p>
          )}
          {me && (
            <p className="small">
              Sua aprovação aqui: <strong>{fmt(me.approvalByRegion[selected] as number)}%</strong>
            </p>
          )}
          {crises.map((c) => (
            <p key={c.crisisId} className="warn small">
              Crise em andamento: {c.title}
            </p>
          ))}
          <h3>Obras na região</h3>
          {projects.length === 0 ? (
            <p className="muted small">Nenhuma obra em execução.</p>
          ) : (
            <ul className="plain">
              {projects.map((p) => (
                <li key={p.projectId} className="small">
                  <strong>{p.title}</strong>
                  <span className="muted"> · {formatCredits(p.costCents)} créditos · até {describeGameTime(p.completesAtGameTimeMs).label}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="legend" aria-label="Legenda das cores do mapa">
        {SERVICE_LEVEL_LABEL.map((label, i) => (
          <span key={label} className="legend-item">
            <span className={`swatch lvl-${i}`} aria-hidden="true" /> {label}
          </span>
        ))}
        <span className="muted small"> · cor e número mostram os serviços públicos</span>
      </div>

      <h3>Indicadores do país</h3>
      <ul className="indicator-list">
        {INDICATORS.map((k) => {
          const value = latest?.indicators[k] ?? (k === "economicActivity" ? 50 : k === "stability" ? 70 : 50);
          const rating = rateIndicator(k, value);
          const t = trendOf(previous?.indicators[k], value);
          const better = trendIsBetter(k, t.trend);
          return (
            <li key={k}>
              <div className="region-head">
                <span>{INDICATOR_LABELS[k]}</span>
                <span>
                  <strong>{Math.round(value)}</strong>{" "}
                  <span className={`rating rating-${rating.level}`}>{rating.label}</span>{" "}
                  <span className={better === null ? "muted" : better ? "trend-good" : "trend-bad"} title="Variação desde a pesquisa anterior">
                    {TREND_ARROW[t.trend]}
                  </span>
                </span>
              </div>
              <div className="bar" role="meter" aria-label={INDICATOR_LABELS[k]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
                <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
              </div>
            </li>
          );
        })}
        <li>
          <div className="region-head">
            <span>Serviços públicos (média das regiões)</span>
            <span>
              <strong>{Math.round(servicesAvg)}</strong> <span className={`rating rating-${rateIndicator("services", servicesAvg).level}`}>{rateIndicator("services", servicesAvg).label}</span>
            </span>
          </div>
          <div className="bar" role="meter" aria-label="Serviços públicos, média das regiões" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(servicesAvg)}>
            <span style={{ width: `${Math.max(0, Math.min(100, servicesAvg))}%` }} />
          </div>
        </li>
      </ul>
      <p className="muted small">Menor é melhor na pressão do custo de vida. Setas mostram a mudança desde a pesquisa anterior.</p>
    </section>
  );
}
