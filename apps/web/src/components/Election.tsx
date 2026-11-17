import { useMemo, useState } from "react";
import { ELECTION } from "@republica/config";
import {
  CAMPAIGN_ACTION_LABELS,
  ELECTION_PHASE_LABELS,
  OFFICES,
  OFFICE_LABELS,
  REGION_IDS,
  REGION_LABELS,
  type CommandResult,
  type GameEvent,
  type Office,
  type RegionId,
} from "@republica/contracts";
import { GAME_MONTH_MS } from "@republica/config";
import { describeGameTime } from "../lib/calendar";
import { selectElection, sameCandidate, type Candidate } from "../lib/election";

interface Props {
  events: readonly GameEvent[];
  gameTimeMs: number;
  participantId: string;
  nameOf: (id: string) => string;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
}

const TIE_LABEL = { TRUST: "desempate por confiança", DELIVERIES: "desempate por entregas", DRAW: "desempate por sorteio com semente" } as const;

export function Election({ events, gameTimeMs, participantId, nameOf, onCommand }: Props) {
  const el = useMemo(() => selectElection(events), [events]);
  const [office, setOffice] = useState<Office>("PRESIDENT");
  const [region, setRegion] = useState<RegionId>("NORTE");
  const [pending, setPending] = useState<string | null>(null);

  const send = async (key: string, type: string, payload: unknown) => {
    setPending(key);
    try {
      await onCommand(type, payload);
    } finally {
      setPending(null);
    }
  };

  const label = (c: Candidate): string => (c.kind === "VIRTUAL" ? "Candidato virtual" : c.participantId === participantId ? "Você" : nameOf(c.participantId));
  const myOffice = el.candidacies[participantId];
  const inRace = el.races.some((r) => r.candidates.some((c) => c.kind === "HUMAN" && c.participantId === participantId));
  const monthsLeft = el.endsAtGameTimeMs !== null ? Math.max(0, Math.ceil((el.endsAtGameTimeMs - gameTimeMs) / GAME_MONTH_MS)) : null;

  return (
    <section className="card election">
      <h2>Eleição</h2>
      <p className="small">
        Mandato {el.term} · <span className="chip chip-running">{ELECTION_PHASE_LABELS[el.phase]}</span>
        {monthsLeft !== null && <span className="muted"> · apuração em cerca de {monthsLeft} {monthsLeft === 1 ? "mês" : "meses"}</span>}
      </p>
      <p className="muted small">
        Candidaturas abrem no início do mês 42 e fecham no fim do 43; campanha nos meses 44 a 48; apuração ao fim do mandato. O governo segue funcionando. Quem
        perde continua no jogo em outro cargo.
      </p>

      {el.phase === "CANDIDACY" && (
        <>
          <h3>Sua candidatura</h3>
          <p className="small">
            {myOffice ? (
              <>
                Inscrito para <strong>{OFFICE_LABELS[myOffice]}</strong>. Você pode trocar até {el.candidacyClosesAtGameTimeMs !== null ? describeGameTime(el.candidacyClosesAtGameTimeMs).label : "o fechamento"}.
              </>
            ) : (
              <>Quem não escolher tenta continuar no cargo atual. Cada cargo também tem um candidato virtual, então você pode perder.</>
            )}
          </p>
          <div className="fields">
            <label>
              Cargo disputado
              <select value={office} onChange={(e) => setOffice(e.target.value as Office)}>
                {OFFICES.map((o) => (
                  <option key={o} value={o}>
                    {OFFICE_LABELS[o]}
                  </option>
                ))}
              </select>
            </label>
            <button className="primary" disabled={pending !== null} onClick={() => void send("reg", "election.register", { office })}>
              {pending === "reg" ? "Enviando…" : "Candidatar-se"}
            </button>
          </div>
          {Object.keys(el.candidacies).length > 0 && (
            <ul className="plain">
              {Object.entries(el.candidacies).map(([id, o]) => (
                <li key={id} className="small">
                  {id === participantId ? "Você" : nameOf(id)}: {OFFICE_LABELS[o]}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {el.phase === "CAMPAIGN" && (
        <>
          <h3>Campanha</h3>
          {inRace ? (
            <>
              <p className="small">
                Recursos de campanha: <strong>{el.myUnits ?? 0}</strong> (chegam mais {ELECTION.monthlyCampaignUnits} por mês). Os recursos são só seus; os atos são públicos.
              </p>
              <div className="fields">
                <label>
                  Região do ato
                  <select value={region} onChange={(e) => setRegion(e.target.value as RegionId)}>
                    {REGION_IDS.map((r) => (
                      <option key={r} value={r}>
                        {REGION_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={pending !== null || (el.myUnits ?? 0) < ELECTION.campaign.rallyCost}
                  onClick={() => void send("rally", "campaign.act", { action: "RALLY", region })}
                >
                  {CAMPAIGN_ACTION_LABELS.RALLY} (custa {ELECTION.campaign.rallyCost})
                </button>
                <button
                  disabled={pending !== null || (el.myUnits ?? 0) < ELECTION.campaign.mediaCost}
                  onClick={() => void send("media", "campaign.act", { action: "MEDIA" })}
                >
                  {CAMPAIGN_ACTION_LABELS.MEDIA} (custa {ELECTION.campaign.mediaCost})
                </button>
              </div>
              {(el.myUnits ?? 0) < ELECTION.campaign.rallyCost && <p className="warn small">Sem recursos de campanha agora. Mais chegam todo mês.</p>}
            </>
          ) : (
            <p className="muted small">Você não concorre neste mandato (candidatura restrita ou sem inscrição válida). Seguirá com um cargo após a apuração.</p>
          )}

          <h3>Disputas</h3>
          <ul className="plain">
            {el.races.map((r) => (
              <li key={r.office} className="small">
                <strong>{OFFICE_LABELS[r.office]}</strong>: {r.candidates.map(label).join(", ")}
              </li>
            ))}
          </ul>

          {el.latestPoll ? (
            <>
              <h3>Última pesquisa</h3>
              <p className="muted small">
                Estimativas com margem de erro de ±{el.latestPoll.marginPoints} pontos. Não são o resultado.
              </p>
              <table className="table">
                <thead>
                  <tr>
                    <th>Cargo</th>
                    <th>Estimativa</th>
                  </tr>
                </thead>
                <tbody>
                  {el.latestPoll.races.map((r) => (
                    <tr key={r.office}>
                      <td>{OFFICE_LABELS[r.office]}</td>
                      <td>
                        {r.estimates.map((e) => (
                          <span key={e.candidate.kind === "HUMAN" ? e.candidate.participantId : e.candidate.id} className={e.candidate.kind === "HUMAN" && e.candidate.participantId === participantId ? "mine" : undefined}>
                            {label(e.candidate)}: {e.estimate.toFixed(1).replace(".", ",")}%{" · "}
                          </span>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : (
            <p className="muted small">A primeira pesquisa sai ao fim do mês 44.</p>
          )}
        </>
      )}

      {el.lastResult && (
        <details className="history" open={el.phase === "GOVERNMENT"}>
          <summary className="small">
            <strong>Resultado da eleição do mandato {el.lastResult.term}</strong>
          </summary>
          {el.lastResult.relaxedMatching && <p className="warn small">Um personagem ficou no cargo que disputou por falta de outra opção.</p>}
          <ul className="plain">
            {el.lastResult.races.map((r) => (
              <li key={r.office} className="small">
                <strong>{OFFICE_LABELS[r.office]}</strong>: vencedor {label(r.winner)}
                {r.tieBreak ? ` (${TIE_LABEL[r.tieBreak]})` : ""}
                <br />
                <span className="muted">
                  {r.totals.map((t) => `${label(t.candidate)}: ${t.votes}${sameCandidate(t.candidate, r.winner) ? " ✔" : ""}`).join(" · ")}
                </span>
                <details>
                  <summary className="muted small">Resultado por região</summary>
                  <table className="table">
                    <tbody>
                      {REGION_IDS.map((reg) => (
                        <tr key={reg}>
                          <td>{REGION_LABELS[reg]}</td>
                          <td>{r.totals.map((t) => `${label(t.candidate)}: ${t.byRegion[reg]}`).join(" · ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </details>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
