import { useMemo, useState } from "react";
import { CASE_STAGE_LABELS, OFFICE_LABELS, type CommandResult, type GameEvent, type Office } from "@republica/contracts";
import { INTEGRITY } from "@republica/config";
import { describeGameTime } from "../lib/calendar";
import { selectCases, type CaseView } from "../lib/integrity";
import { formatCredits } from "../lib/world";

interface Props {
  events: readonly GameEvent[];
  office: Office | null;
  participantId: string;
  nameOf: (id: string) => string;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
}

const VOTE_LABEL = { CONDEMN: "condenar", ACQUIT: "absolver", ABSENT: "não votou" } as const;

function CaseCard({ c, isCourt, participantId, nameOf, pending, send }: {
  c: CaseView;
  isCourt: boolean;
  participantId: string;
  nameOf: (id: string) => string;
  pending: string | null;
  send: (key: string, type: string, payload: unknown) => Promise<void>;
}) {
  const impeded = c.targetParticipantId === participantId;
  const key = (a: string) => `${c.caseId}:${a}`;
  return (
    <li className={`bill${c.stage === "DECIDED" ? " closed" : ""}`}>
      <div className="card-head">
        <span className="tag">{CASE_STAGE_LABELS[c.stage]}</span>
        <strong>
          Caso {c.caseId}: {OFFICE_LABELS[c.targetOffice]}
        </strong>
        <span className="muted small">{c.targetParticipantId === participantId ? "Você" : nameOf(c.targetParticipantId)}</span>
      </div>

      {c.stage === "SUSPICION" && (
        <p className="small">
          Há indícios, mas <strong>nada foi provado</strong>. Se o STF não abrir investigação até{" "}
          {c.autoOpenAtGameTimeMs !== null ? describeGameTime(c.autoOpenAtGameTimeMs).label : "o prazo"}, ela abre de ofício.
        </p>
      )}
      {c.stage === "INVESTIGATION" && (
        <p className="small">
          Investigação {c.exOfficio ? "aberta de ofício" : "aberta pelo STF"}. Evidências anexadas: <strong>{c.evidenceCount}</strong>. O colegiado decide em{" "}
          {c.closesAtGameTimeMs !== null ? describeGameTime(c.closesAtGameTimeMs).label : "breve"}. Ainda não há condenação.
        </p>
      )}
      {c.stage === "DECIDED" && (
        <>
          <p className="small">
            Decisão: <strong>{c.decision === "GUILTY" ? "condenado" : "absolvido"}</strong>. Evidências: {c.evidenceCount}.
          </p>
          <p className="muted small">{c.votes.map((v) => `${v.member}: ${VOTE_LABEL[v.vote]}`).join(" · ")}</p>
          {c.decision === "GUILTY" && c.consequences && (
            <p className="small">
              Consequências: confiança −{c.consequences.trustLoss}, influência −{c.consequences.influenceLoss}, multa de {formatCredits(c.consequences.fine)} créditos e
              candidatura restrita
              {c.consequences.restrictedUntilGameTimeMs !== null ? ` até ${describeGameTime(c.consequences.restrictedUntilGameTimeMs).label}` : ""}. O jogador segue
              no cargo.
            </p>
          )}
          {c.exposed && (
            <p className="small">
              Esquema revelado: “{c.exposed.title}”, vantagem de {formatCredits(c.exposed.advantage)} créditos.
            </p>
          )}
        </>
      )}

      {isCourt && c.stage === "SUSPICION" && (
        <div className="actions">
          <button className="primary" disabled={pending !== null || impeded} onClick={() => void send(key("O"), "investigation.open", { caseId: c.caseId })}>
            {pending === key("O") ? "Enviando…" : "Abrir investigação"}
          </button>
          {impeded && <span className="warn small">Você está impedido: o caso é do seu cargo.</span>}
        </div>
      )}
      {isCourt && c.stage === "INVESTIGATION" && (
        <div className="actions">
          {impeded ? (
            <span className="warn small">Você está impedido de votar: o caso é do seu cargo.</span>
          ) : c.myVote ? (
            <span className="small">Seu voto está registrado e fica reservado até a decisão: {VOTE_LABEL[c.myVote]}.</span>
          ) : (
            <>
              <button disabled={pending !== null} onClick={() => void send(key("C"), "court.vote", { caseId: c.caseId, vote: "CONDEMN" })}>
                Votar para condenar
              </button>
              <button disabled={pending !== null} onClick={() => void send(key("A"), "court.vote", { caseId: c.caseId, vote: "ACQUIT" })}>
                Votar para absolver
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}

export function Integrity({ events, office, participantId, nameOf, onCommand }: Props) {
  const cases = useMemo(() => selectCases(events), [events]);
  const [pending, setPending] = useState<string | null>(null);
  const isCourt = office === "COURT";
  const send = async (key: string, type: string, payload: unknown) => {
    setPending(key);
    try {
      await onCommand(type, payload);
    } finally {
      setPending(null);
    }
  };
  const ordered = [...cases].sort((a, b) => Number(a.stage === "DECIDED") - Number(b.stage === "DECIDED"));

  return (
    <section className="card integrity">
      <h2>Fiscalização</h2>
      <p className="muted small">
        Suspeita, investigação e decisão são etapas diferentes. Só o colegiado do STF (cinco votos, quatro deles virtuais, {INTEGRITY.condemnVotes} para condenar)
        decide, e só depois disso algo é tratado como culpa.
      </p>
      {isCourt && (
        <p className="muted small">Você preside o STF: pode abrir investigações e votar, sempre fora dos casos do seu próprio cargo.</p>
      )}
      {cases.length === 0 ? (
        <p className="muted small">Nenhum caso em andamento.</p>
      ) : (
        <ul className="bills">
          {ordered.map((c) => (
            <CaseCard key={c.caseId} c={c} isCourt={isCourt} participantId={participantId} nameOf={nameOf} pending={pending} send={send} />
          ))}
        </ul>
      )}
    </section>
  );
}
