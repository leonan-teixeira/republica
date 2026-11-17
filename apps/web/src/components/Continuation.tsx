import { useState } from "react";
import type { CommandResult } from "@republica/contracts";
import { describeGameTime } from "../lib/calendar";
import { VERDICT_LABEL, type SessionView } from "../lib/session";

interface Props {
  session: SessionView;
  participantId: string;
  humans: number;
  nameOf: (id: string) => string;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
}

/** Fim de mandato: resumo parcial e votação da sala. O jogo segue enquanto isso. */
export function Continuation({ session, participantId, humans, nameOf, onCommand }: Props) {
  const [pending, setPending] = useState(false);
  const c = session.continuation;
  const summary = session.termSummary;
  if (!c || !summary) return null;

  const end = Object.values(c.votes).filter((v) => v).length;
  const keep = Object.values(c.votes).filter((v) => !v).length;
  const mine = c.votes[participantId];
  const vote = async (value: boolean) => {
    setPending(true);
    try {
      await onCommand("continuation.vote", { end: value });
    } finally {
      setPending(false);
    }
  };

  return (
    <section className="card continuation">
      <h2>Fim do mandato {c.term}</h2>
      <p className="small">
        Resultado do país: <strong>{VERDICT_LABEL[summary.national.verdict]}</strong> (índice {summary.national.index.toFixed(1).replace(".", ",")}). Pontuação parcial dos
        personagens, sem o objetivo pessoal:
      </p>
      <ol className="small">
        {summary.ranking.map((r) => (
          <li key={r.participantId}>
            {r.participantId === participantId ? "Você" : nameOf(r.participantId)}: {r.score.toFixed(1).replace(".", ",")}
          </li>
        ))}
      </ol>
      <p className="small">A sala decide por maioria estrita se continua ou encerra. Sem maioria por encerrar, o jogo continua em {describeGameTime(c.closesAtGameTimeMs).label}.</p>
      <div className="actions">
        <button className={mine === false ? "primary" : undefined} disabled={pending} onClick={() => void vote(false)}>
          Continuar
        </button>
        <button className={mine === true ? "primary" : undefined} disabled={pending} onClick={() => void vote(true)}>
          Encerrar a sessão
        </button>
      </div>
      <p className="muted small">
        Votos: {keep} por continuar, {end} por encerrar, de {humans} jogadores.
      </p>
    </section>
  );
}
