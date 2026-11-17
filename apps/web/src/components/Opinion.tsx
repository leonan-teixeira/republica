import { useMemo, useState } from "react";
import { COMMUNICATION } from "@republica/config";
import {
  INDICATOR_LABELS,
  INDICATORS,
  OFFICE_LABELS,
  PROMISE_DEADLINE_MONTHS,
  REGION_IDS,
  REGION_LABELS,
  type CommandResult,
  type GameEvent,
  type Office,
} from "@republica/contracts";
import { describeGameTime } from "../lib/calendar";
import { selectBills } from "../lib/legislation";
import { mySubjects, selectPopulation } from "../lib/population";
import type { WorldView } from "../lib/world";

interface Props {
  events: readonly GameEvent[];
  world: WorldView;
  participantId: string;
  officeOf: (participantId: string) => Office | null;
  nameOf: (id: string) => string;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
}

const STATUS_LABEL = { PENDING: "em aberto", KEPT: "cumprida", BROKEN: "não cumprida" } as const;
const fmt = (n: number): string => n.toFixed(1).replace(".", ",");

function Meter({ value, label }: { value: number; label: string }) {
  return (
    <div className="bar" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
      <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Opinion({ events, world, participantId, officeOf, nameOf, onCommand }: Props) {
  const pop = useMemo(() => selectPopulation(events), [events]);
  const bills = useMemo(() => selectBills(events, nameOf), [events]); // eslint-disable-line react-hooks/exhaustive-deps
  const subjects = useMemo(() => mySubjects(participantId, bills, world, pop), [participantId, bills, world, pop]);

  const [template, setTemplate] = useState<"EXPLAIN" | "PROMISE">("EXPLAIN");
  const [subjectKey, setSubjectKey] = useState("");
  const [deadline, setDeadline] = useState<number>(6);
  const [pending, setPending] = useState(false);

  const latest = pop.latest;
  const me = latest?.characters.find((c) => c.participantId === participantId);
  const eligible = subjects.filter((s) => template === "EXPLAIN" || s.open);
  const chosen = eligible.find((s) => `${s.type}:${s.id}` === subjectKey) ?? eligible[0];
  const myPromises = pop.promises.filter((p) => p.authorParticipantId === participantId);
  const openPromises = myPromises.filter((p) => p.status === "PENDING").length;
  const ranking = [...(latest?.characters ?? [])].sort((a, b) => b.approval - a.approval);

  const send = async () => {
    if (!chosen) return;
    setPending(true);
    try {
      await onCommand("feed.publish", {
        template,
        subjectType: chosen.type,
        subjectId: chosen.id,
        ...(template === "PROMISE" ? { deadlineMonths: deadline } : {}),
      });
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="card opinion">
      <h2>Opinião pública</h2>
      {!latest ? (
        <p className="muted small">A primeira pesquisa sai ao fim do primeiro mês.</p>
      ) : (
        <>
          <p className="muted small">Pesquisa do {latest.month}º mês. A aprovação muda devagar e depende de condições, confiança e resultados atribuídos.</p>
          <ul className="plain indicators">
            {INDICATORS.map((k) => (
              <li key={k}>
                <div className="region-head">
                  <span>{INDICATOR_LABELS[k]}</span>
                  <strong>{Math.round(latest.indicators[k])}</strong>
                </div>
                <Meter value={latest.indicators[k]} label={INDICATOR_LABELS[k]} />
              </li>
            ))}
          </ul>
          <p className="muted small">Menor é melhor na pressão do custo de vida.</p>

          {me && (
            <>
              <h3>Sua aprovação por região</h3>
              <p className="small">
                Geral: <strong>{fmt(me.approval)}%</strong> · Confiança: <strong>{fmt(me.trust)}</strong> · Promessas: {me.promisesKept} cumpridas,{" "}
                {me.promisesBroken} não cumpridas
              </p>
              <ul className="regions">
                {REGION_IDS.map((r) => (
                  <li key={r}>
                    <div className="region-head">
                      <span>{REGION_LABELS[r]}</span>
                      <strong>{fmt(me.approvalByRegion[r] as number)}%</strong>
                    </div>
                    <Meter value={me.approvalByRegion[r] as number} label={`Sua aprovação em ${REGION_LABELS[r]}`} />
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3>Pesquisa entre os personagens</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Personagem</th>
                <th>Aprovação</th>
                <th>Confiança</th>
                <th>Promessas</th>
              </tr>
            </thead>
            <tbody>
              {ranking.map((c) => {
                const office = officeOf(c.participantId);
                return (
                  <tr key={c.participantId} className={c.participantId === participantId ? "mine" : undefined}>
                    <td>
                      {c.participantId === participantId ? "Você" : nameOf(c.participantId)}
                      {office && <span className="muted small"> · {OFFICE_LABELS[office]}</span>}
                    </td>
                    <td>{fmt(c.approval)}%</td>
                    <td>{fmt(c.trust)}</td>
                    <td>
                      {c.promisesKept}/{c.promisesKept + c.promisesBroken}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}

      <h3>Comunicar</h3>
      <p className="muted small">
        Só dá para falar de fatos públicos em que você teve papel. Até {COMMUNICATION.perMonth} comunicados por mês, com {COMMUNICATION.cooldownRealSeconds} s entre
        eles. Repetir o mesmo fato rende cada vez menos, e explicar não muda um resultado ruim.
      </p>
      {subjects.length === 0 ? (
        <p className="muted small">Você ainda não tem obras nem leis suas para comentar.</p>
      ) : (
        <div className="fields">
          <label>
            Tipo
            <select value={template} onChange={(e) => setTemplate(e.target.value as "EXPLAIN" | "PROMISE")}>
              <option value="EXPLAIN">Explicar e prestar contas</option>
              <option value="PROMISE">Fazer uma promessa</option>
            </select>
          </label>
          <label>
            Fato
            <select value={chosen ? `${chosen.type}:${chosen.id}` : ""} onChange={(e) => setSubjectKey(e.target.value)} disabled={eligible.length === 0}>
              {eligible.length === 0 && <option value="">Nada em andamento</option>}
              {eligible.map((s) => (
                <option key={`${s.type}:${s.id}`} value={`${s.type}:${s.id}`}>
                  {s.title}
                </option>
              ))}
            </select>
          </label>
          {template === "PROMISE" && (
            <label>
              Prazo
              <select value={deadline} onChange={(e) => setDeadline(Number(e.target.value))}>
                {PROMISE_DEADLINE_MONTHS.map((n) => (
                  <option key={n} value={n}>
                    {n} meses
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            className="primary"
            disabled={pending || !chosen || (template === "PROMISE" && openPromises >= COMMUNICATION.maxPendingPromises)}
            onClick={() => void send()}
          >
            {pending ? "Enviando…" : template === "PROMISE" ? "Prometer" : "Publicar comunicado"}
          </button>
        </div>
      )}
      {template === "PROMISE" && (
        <p className="muted small">
          Cumprida: +{COMMUNICATION.promiseKeptTrust} de confiança. Não cumprida: {COMMUNICATION.promiseBrokenTrust}. Em aberto: {openPromises}/
          {COMMUNICATION.maxPendingPromises}.
        </p>
      )}

      {myPromises.length > 0 && (
        <>
          <h3>Suas promessas</h3>
          <ul className="plain">
            {myPromises.map((p) => (
              <li key={p.promiseId} className="small">
                <strong>{p.title}</strong> · {STATUS_LABEL[p.status]}
                {p.status === "PENDING" && <span className="muted"> · até {describeGameTime(p.deadlineAtGameTimeMs).label}</span>}
              </li>
            ))}
          </ul>
        </>
      )}

      {pop.history.length > 0 && (
        <details className="history">
          <summary className="small muted">Histórico de resultados ({pop.history.length} meses)</summary>
          <table className="table">
            <thead>
              <tr>
                <th>Mês</th>
                <th>Sua aprovação</th>
                <th>Confiança</th>
                <th>Atividade</th>
                <th>Emprego</th>
                <th>Custo de vida</th>
              </tr>
            </thead>
            <tbody>
              {[...pop.history].reverse().slice(0, 24).map((h) => {
                const c = h.characters.find((x) => x.participantId === participantId);
                return (
                  <tr key={h.month}>
                    <td>{h.month}</td>
                    <td>{c ? `${fmt(c.approval)}%` : "-"}</td>
                    <td>{c ? fmt(c.trust) : "-"}</td>
                    <td>{Math.round(h.indicators.economicActivity)}</td>
                    <td>{Math.round(h.indicators.employment)}</td>
                    <td>{Math.round(h.indicators.costOfLiving)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}
