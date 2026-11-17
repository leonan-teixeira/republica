import { INDICATOR_LABELS, INDICATORS, OFFICE_LABELS, REGION_IDS, REGION_LABELS } from "@republica/contracts";
import { SESSION } from "@republica/config";
import { formatCredits } from "../lib/world";
import { VERDICT_LABEL, type SessionView } from "../lib/session";
import { Feedback, type FeedbackApi } from "./Feedback";

interface Props {
  ended: NonNullable<SessionView["ended"]>;
  participantId: string;
  nameOf: (id: string) => string;
  onLeave: () => void;
  feedback: FeedbackApi;
}

const fmt = (n: number): string => n.toFixed(1).replace(".", ",");

/** Resumo final: resultado do país, pontuação e trajetória de cada personagem, e objetivos revelados. */
export function FinalSummary({ ended, participantId, nameOf, onLeave, feedback }: Props) {
  const n = ended.national;
  const collapse = ended.reason === "COLLAPSE";
  return (
    <div className="final">
      <h1>{collapse ? "Colapso" : "Fim da sessão"}</h1>
      <p className="lead">
        {collapse
          ? "Um indicador crítico ficou abaixo do limite por meses seguidos. Objetivos pessoais não transformam um colapso em vitória: veja a contribuição de cada um."
          : "A sala decidiu encerrar. O resultado combina o país e o desempenho de cada personagem."}
      </p>
      <p className={`verdict verdict-${ended.verdict.toLowerCase()}`}>
        <strong>{VERDICT_LABEL[ended.verdict]}</strong>
        {!collapse && <span className="muted"> · índice geral {fmt(n.index)}</span>}
      </p>

      <section className="card">
        <h2>O país</h2>
        <ul className="plain">
          {INDICATORS.map((k) => (
            <li key={k}>
              {INDICATOR_LABELS[k]}: <strong>{Math.round(n.indicators[k])}</strong>
            </li>
          ))}
          <li>
            Serviços públicos (média): <strong>{fmt(n.servicesAverage)}</strong>
            <span className="muted"> · {REGION_IDS.map((r) => `${REGION_LABELS[r]} ${Math.round(n.regions[r])}`).join(" · ")}</span>
          </li>
          <li>
            Tesouro: {formatCredits(n.treasury)} livres e {formatCredits(n.reserved)} reservados
          </li>
        </ul>
        <p className="small muted">
          {n.lawsEnacted} lei(s) em vigor · {n.programsCompleted} programa(s) de lei concluído(s) · {n.projectsCompleted} obra(s) concluída(s) · {n.crisesResolved} crise(s) encerrada(s) ·{" "}
          {n.casesGuilty} condenação(ões) e {n.casesAcquitted} absolvição(ões) · {n.promisesKept} promessa(s) cumprida(s) e {n.promisesBroken} não cumprida(s)
        </p>
      </section>

      <section className="card">
        <h2>Personagens</h2>
        <p className="muted small">
          Pontuação: {Math.round(SESSION.score.contribution * 100)}% contribuição para resultados, {Math.round(SESSION.score.trust * 100)}% confiança pública,{" "}
          {Math.round(SESSION.score.objective * 100)}% objetivo pessoal, {Math.round(SESSION.score.trajectory * 100)}% trajetória eleitoral.
        </p>
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Personagem</th>
              <th>Pontos</th>
              <th>Contribuição</th>
              <th>Confiança</th>
              <th>Objetivo</th>
              <th>Eleições</th>
            </tr>
          </thead>
          <tbody>
            {ended.ranking.map((r, i) => (
              <tr key={r.participantId} className={r.participantId === participantId ? "mine" : undefined}>
                <td>{i + 1}</td>
                <td>
                  {r.participantId === participantId ? "Você" : nameOf(r.participantId)}
                  {r.office && <span className="muted small"> · {OFFICE_LABELS[r.office]}</span>}
                </td>
                <td>
                  <strong>{fmt(r.score)}</strong>
                </td>
                <td>{fmt(r.contribution)}</td>
                <td>{fmt(r.trust)}</td>
                <td>
                  {r.objective ? (
                    <>
                      {r.objective.label}: {Math.round(r.objective.progress)}%{r.objective.secret && <span className="muted small"> (era secreto)</span>}
                    </>
                  ) : (
                    "-"
                  )}
                </td>
                <td>
                  {r.elections.won}/{r.elections.ran}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <Feedback api={feedback} open />

      <button className="primary" onClick={onLeave}>
        Sair da partida
      </button>
    </div>
  );
}
