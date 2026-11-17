import { useMemo, useState } from "react";
import { LEGISLATION } from "@republica/config";
import {
  BILL_STAGE_LABELS,
  DURATION_OPTIONS,
  HOUSE_LABELS,
  INVESTMENT_OPTIONS,
  OFFICE_LABELS,
  PROPOSER_OFFICES,
  REGION_IDS,
  REGION_LABELS,
  SECTORS,
  SECTOR_LABELS,
  TENDENCY_LABELS,
  type BillStage,
  type CommandResult,
  type GameEvent,
  type Office,
  type RegionId,
  type Sector,
} from "@republica/contracts";
import { describeGameTime } from "../lib/calendar";
import { availableActions, isOpen, selectBills, type BillView } from "../lib/legislation";
import { formatCredits } from "../lib/world";

interface Props {
  events: readonly GameEvent[];
  office: Office | null;
  participantId: string;
  treasuryCents: number;
  nameOf: (id: string) => string;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
}

const months = (n: number): string => `${n} ${n === 1 ? "mês" : "meses"}`;

interface Terms {
  sector: Sector;
  region: RegionId;
  investment: number;
  durationMonths: number;
}

function TermsFields({ value, onChange, disabled }: { value: Terms; onChange: (t: Terms) => void; disabled?: boolean }) {
  return (
    <div className="fields">
      <label>
        Setor
        <select disabled={disabled} value={value.sector} onChange={(e) => onChange({ ...value, sector: e.target.value as Sector })}>
          {SECTORS.map((s) => (
            <option key={s} value={s}>
              {SECTOR_LABELS[s]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Região
        <select disabled={disabled} value={value.region} onChange={(e) => onChange({ ...value, region: e.target.value as RegionId })}>
          {REGION_IDS.map((r) => (
            <option key={r} value={r}>
              {REGION_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Investimento
        <select disabled={disabled} value={value.investment} onChange={(e) => onChange({ ...value, investment: Number(e.target.value) })}>
          {INVESTMENT_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n} créditos
            </option>
          ))}
        </select>
      </label>
      <label>
        Duração
        <select disabled={disabled} value={value.durationMonths} onChange={(e) => onChange({ ...value, durationMonths: Number(e.target.value) })}>
          {DURATION_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {months(n)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function BillCard({
  bill,
  office,
  nameOf,
  treasuryCents,
  pending,
  send,
}: {
  bill: BillView;
  office: Office | null;
  nameOf: (id: string) => string;
  treasuryCents: number;
  pending: string | null;
  send: (key: string, type: string, payload: unknown) => Promise<void>;
}) {
  const actions = availableActions(bill, office);
  const investmentCents = bill.investment;
  const [amend, setAmend] = useState<Terms | null>(null);
  const canAmend = bill.returns < LEGISLATION.maxReturns;
  const key = (a: string) => `${bill.billId}:${a}`;
  const unfunded = investmentCents > treasuryCents;

  return (
    <li className={`bill${isOpen(bill) ? "" : " closed"}`}>
      <div className="card-head">
        <span className="tag">{BILL_STAGE_LABELS[bill.stage as BillStage]}</span>
        <strong>{bill.title}</strong>
        {bill.version > 1 && <span className="muted small">versão {bill.version}</span>}
      </div>
      <p className="small">
        {formatCredits(investmentCents)} créditos · {months(bill.durationMonths)} · {SECTOR_LABELS[bill.sector]}. Autor:{" "}
        {nameOf(bill.authorParticipantId)} ({OFFICE_LABELS[bill.authorOffice]}).
      </p>
      {bill.justification && <p className="muted small">“{bill.justification}”</p>}
      {bill.deadlineAtGameTimeMs !== null && isOpen(bill) && (
        <p className="muted small">
          {bill.stage === "CHAMBER_VOTE" || bill.stage === "SENATE_VOTE"
            ? "Votação encerra em "
            : bill.stage === "AWAITING_SANCTION"
              ? "Sanção automática em "
              : "Arquiva se não for pautado até "}
          {describeGameTime(bill.deadlineAtGameTimeMs).label}.
        </p>
      )}

      {bill.vote && (
        <div className="tendencies">
          <p className="small">
            <strong>Tendência das bancadas {bill.vote.house === "CHAMBER" ? "da Câmara" : "do Senado"}</strong>
            {bill.vote.supported ? " (com apoio público da presidência)" : ""}. Aprovar exige 3 das 5 bancadas.
          </p>
          <ul className="bancadas">
            {bill.vote.tendencies.map((t) => (
              <li key={t.bancadaId} className={`tend-${t.tendency.toLowerCase()}`}>
                <span>{t.name}</span>
                <strong>{TENDENCY_LABELS[t.tendency]}</strong>
              </li>
            ))}
          </ul>
          <p className="muted small">“Indecisa” pode virar para qualquer lado no voto. O apoio da presidência nunca garante aprovação.</p>
        </div>
      )}

      {bill.lastVote && (
        <p className="small">
          Última votação ({HOUSE_LABELS[bill.lastVote.house]}, versão {bill.lastVote.version}):{" "}
          <strong>{bill.lastVote.approved ? "aprovado" : "rejeitado"}</strong> por {bill.lastVote.yes} a {bill.lastVote.no}.{" "}
          <span className="muted">
            {bill.lastVote.results.map((r) => `${r.name}: ${r.vote === "SIM" ? "sim" : "não"}`).join(" · ")}
          </span>
        </p>
      )}

      {bill.stage === "ENACTED" && bill.programFunded === false && (
        <p className="warn small">Em vigor, mas sem verba: o programa não foi executado.</p>
      )}

      {actions.length > 0 && (
        <div className="actions">
          {actions.includes("SCHEDULE") && (
            <button className="primary" disabled={pending !== null} onClick={() => void send(key("S"), "bill.schedule", { billId: bill.billId })}>
              {pending === key("S") ? "Enviando…" : "Colocar em votação"}
            </button>
          )}
          {actions.includes("SUPPORT") && (
            <button disabled={pending !== null} onClick={() => void send(key("P"), "bill.support", { billId: bill.billId })}>
              {pending === key("P") ? "Enviando…" : "Declarar apoio público"}
            </button>
          )}
          {actions.includes("SANCTION") && (
            <button className="primary" disabled={pending !== null || unfunded} onClick={() => void send(key("OK"), "bill.sanction", { billId: bill.billId })}>
              {pending === key("OK") ? "Enviando…" : "Sancionar"}
            </button>
          )}
          {actions.includes("VETO") && (
            <button disabled={pending !== null} onClick={() => void send(key("V"), "bill.veto", { billId: bill.billId })}>
              {pending === key("V") ? "Enviando…" : "Vetar"}
            </button>
          )}
          {actions.includes("AMEND") && (
            <button
              disabled={pending !== null || !canAmend}
              onClick={() =>
                setAmend(amend ? null : { sector: bill.sector, region: bill.region, investment: bill.investment / 100, durationMonths: bill.durationMonths })
              }
            >
              {amend ? "Cancelar emenda" : "Emendar e devolver"}
            </button>
          )}
        </div>
      )}
      {actions.includes("SANCTION") && unfunded && (
        <p className="warn small">
          Verba insuficiente para sancionar: custa {formatCredits(investmentCents)} e o tesouro livre tem {formatCredits(treasuryCents)}. Você pode vetar ou
          esperar a sanção automática (sem verba).
        </p>
      )}
      {actions.includes("AMEND") && !canAmend && (
        <p className="warn small">O projeto já voltou à Câmara {LEGISLATION.maxReturns} vezes. O Senado só pode votar como está ou deixá-lo arquivar.</p>
      )}
      {amend && (
        <div className="amend">
          <p className="small muted">Qualquer mudança é material: o projeto volta à Câmara e precisa ser pautado de novo em {months(LEGISLATION.agendaDeadlineMonths)}.</p>
          <TermsFields value={amend} onChange={setAmend} />
          <button
            className="primary"
            disabled={pending !== null}
            onClick={() => {
              const changes: Record<string, unknown> = {};
              if (amend.sector !== bill.sector) changes["sector"] = amend.sector;
              if (amend.region !== bill.region) changes["region"] = amend.region;
              if (amend.investment * 100 !== bill.investment) changes["investment"] = amend.investment;
              if (amend.durationMonths !== bill.durationMonths) changes["durationMonths"] = amend.durationMonths;
              void send(key("A"), "bill.amend", { billId: bill.billId, changes }).then(() => setAmend(null));
            }}
          >
            {pending === key("A") ? "Enviando…" : "Enviar emenda"}
          </button>
        </div>
      )}

      {bill.history.length > 0 && (
        <details className="history">
          <summary className="small muted">Histórico e autoria ({bill.history.length})</summary>
          <ul className="plain">
            {bill.history.map((h) => (
              <li key={h.sequence} className="small">
                <span className="muted">{describeGameTime(h.gameTimeMs).label}: </span>
                {h.text}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function Congress({ events, office, participantId, treasuryCents, nameOf, onCommand }: Props) {
  const bills = useMemo(() => selectBills(events, nameOf), [events]); // eslint-disable-line react-hooks/exhaustive-deps
  const [pending, setPending] = useState<string | null>(null);
  const [draft, setDraft] = useState<Terms>({ sector: "HEALTH", region: "NORDESTE", investment: 10, durationMonths: 6 });
  const [justification, setJustification] = useState("");

  const send = async (key: string, type: string, payload: unknown) => {
    setPending(key);
    try {
      await onCommand(type, payload);
    } finally {
      setPending(null);
    }
  };

  const mineOpen = bills.filter((b) => b.authorParticipantId === participantId && isOpen(b)).length;
  const canPropose = office !== null && PROPOSER_OFFICES.includes(office);
  const ordered = [...bills].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || b.history.length - a.history.length);

  // Tarefas do cargo, para ninguém depender de outro humano para ter o que fazer.
  const tasks = office
    ? bills.flatMap((b) => availableActions(b, office).map((a) => ({ b, a })))
    : [];

  return (
    <section className="card congress">
      <h2>Congresso</h2>
      <p className="muted small">
        Projetos passam pela Câmara, pelo Senado e pela sanção. Os votos vêm das bancadas; a presidência de cada casa controla a pauta, não o resultado.
      </p>

      {office && tasks.length > 0 && (
        <p className="banner">
          Pendente para o seu cargo: {tasks.filter((t) => t.a === "SCHEDULE" || t.a === "SANCTION").length} projeto(s) aguardando sua decisão.
        </p>
      )}

      {canPropose ? (
        <details className="propose" open={bills.length === 0}>
          <summary>
            <strong>Protocolar projeto de lei</strong> <span className="muted small">({mineOpen}/{LEGISLATION.maxOpenBillsPerAuthor} em tramitação)</span>
          </summary>
          <TermsFields value={draft} onChange={setDraft} />
          <label className="block">
            Justificativa (opcional; só informa, não altera o efeito)
            <input value={justification} maxLength={280} onChange={(e) => setJustification(e.target.value)} />
          </label>
          <p className="muted small">
            Se virar lei, reserva {draft.investment} créditos e rende serviços públicos na região ao terminar o programa. Prazo para a Câmara pautar:{" "}
            {months(LEGISLATION.agendaDeadlineMonths)}.
          </p>
          <button
            className="primary"
            disabled={pending !== null || mineOpen >= LEGISLATION.maxOpenBillsPerAuthor}
            onClick={() =>
              void send("propose", "bill.propose", { ...draft, justification }).then(() => setJustification(""))
            }
          >
            {pending === "propose" ? "Enviando…" : "Protocolar"}
          </button>
          {mineOpen >= LEGISLATION.maxOpenBillsPerAuthor && (
            <p className="warn small">Limite de projetos em tramitação atingido. Espere algum terminar.</p>
          )}
        </details>
      ) : (
        <p className="muted small">Seu cargo não protocola projetos de lei.</p>
      )}

      <h3>Em tramitação e encerrados ({bills.length})</h3>
      {bills.length === 0 ? (
        <p className="muted small">Nenhum projeto protocolado ainda.</p>
      ) : (
        <ul className="bills">
          {ordered.map((b) => (
            <BillCard key={b.billId} bill={b} office={office} nameOf={nameOf} treasuryCents={treasuryCents} pending={pending} send={send} />
          ))}
        </ul>
      )}
    </section>
  );
}
