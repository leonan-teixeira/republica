import { useState } from "react";
import { ECONOMY } from "@republica/config";
import { REGION_LABELS, type CardView, type CommandResult, type Office } from "@republica/contracts";
import { describeGameTime } from "../lib/calendar";
import { OFFICE_INFO } from "../lib/selectors";
import { busySlots, formatCredits, optionBlock, type WorldView } from "../lib/world";

interface Props {
  office: Office | null;
  participantId: string;
  world: WorldView;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
}

const CATEGORY_LABEL: Record<CardView["category"], string> = {
  PROJECT: "Projeto",
  CRISIS: "Crise",
  INVESTMENT: "Investimento",
  ARTICULATION: "Articulação",
  OVERSIGHT: "Fiscalização",
  SCHEME: "Oferta reservada",
  COMMUNICATION: "Comunicação",
};

function months(n: number): string {
  return `${n} ${n === 1 ? "mês" : "meses"}`;
}

export function Cabinet({ office, participantId, world, onCommand }: Props) {
  const [pending, setPending] = useState<string | null>(null);
  const busy = busySlots(world, participantId);
  const slots = ECONOMY.workSlotsPerOffice;
  const myProjects = world.projects.filter((p) => p.status === "ACTIVE" && p.executorParticipantId === participantId);

  const send = async (key: string, type: string, payload: unknown) => {
    setPending(key);
    try {
      await onCommand(type, payload);
    } finally {
      setPending(null);
    }
  };

  if (!office) {
    return (
      <section className="card">
        <h2>Seu gabinete</h2>
        <p className="muted">Você ainda não tem um cargo nesta partida.</p>
      </section>
    );
  }

  return (
    <section className="card cabinet">
      <h2>Seu gabinete</h2>
      <p className="office-title">{OFFICE_INFO[office].label}</p>
      <p>{OFFICE_INFO[office].summary}</p>

      <div className="stats">
        <span>
          Posições de trabalho: <strong>{busy}/{slots}</strong> ocupadas
        </span>
        <span>
          Tesouro livre: <strong>{formatCredits(world.treasuryCents)}</strong> créditos
        </span>
      </div>

      {world.resources && (
        <div className="stats private">
          <span>
            Influência: <strong>{world.resources.influence}</strong>
          </span>
          <span>
            Recursos pessoais: <strong>{formatCredits(world.resources.personalFundsCents)}</strong> créditos
          </span>
          {world.resources.restrictedUntilGameTimeMs !== null && (
            <span className="warn">Candidatura restrita até {describeGameTime(world.resources.restrictedUntilGameTimeMs).label}</span>
          )}
          <span className="muted small">Só você vê estes números.</span>
        </div>
      )}
      {world.mySchemes.length > 0 && (
        <p className="banner">
          Você tem {world.mySchemes.length} envolvimento(s) reservado(s). Nada é público agora, mas cada mês traz risco de descoberta; só uma decisão do
          colegiado torna algo público.
        </p>
      )}

      <h3>Cartas aguardando decisão ({world.pendingCards.length})</h3>
      {world.pendingCards.length === 0 && <p className="muted">Nenhuma carta no momento.</p>}
      <ul className="cards">
        {world.pendingCards.map((card) => (
          <li key={card.cardId} className={card.category === "CRISIS" ? "crisis" : card.category === "SCHEME" ? "scheme" : undefined}>
            <div className="card-head">
              <span className="tag">{CATEGORY_LABEL[card.category]}</span>
              <strong>{card.title}</strong>
              <span className="muted small">{REGION_LABELS[card.region]}</span>
            </div>
            <p>{card.situation}</p>
            {card.scheme && (
              <div className="scheme-box">
                <p className="small">
                  <strong>Conduta solicitada:</strong> {card.scheme.conduct}
                </p>
                <p className="small">
                  <strong>Vantagem:</strong> {formatCredits(card.scheme.advantageCents)} créditos pessoais e {card.scheme.influenceGain} de influência.{" "}
                  <strong>Risco aproximado:</strong> {card.scheme.riskLabel}.
                </p>
                <p className="muted small">Só você recebeu esta proposta. Nada exige que você aceite.</p>
              </div>
            )}
            <p className="muted small">
              Prazo: até {describeGameTime(card.expiresAtGameTimeMs).label}. Se ninguém responder: {card.ignoreConsequence}
            </p>
            <ul className="options">
              {card.options.map((o) => {
                const block = optionBlock(o, world, busy, slots);
                const key = `${card.cardId}:${o.id}`;
                return (
                  <li key={o.id}>
                    <div>
                      <strong>{o.label}</strong>
                      <p className="muted small">{o.description}</p>
                      <p className="small">
                        Custo: {o.publicCostCents > 0 ? `${formatCredits(o.publicCostCents)} créditos` : "nenhum"}
                        {o.influenceCost > 0 ? ` + ${o.influenceCost} de influência` : ""}
                        {o.durationMonths ? ` · Duração: ${months(o.durationMonths)}` : ""}
                        {o.requiresWorkSlot ? " · Usa 1 posição de trabalho" : ""}
                      {o.schemeAction === "ACCEPT" ? " · Cria um envolvimento reservado, com risco de descoberta" : ""}
                      </p>
                      {o.effects.length > 0 && (
                        <ul className="effects small">
                          {o.effects.map((t) => (
                            <li key={t}>{t}</li>
                          ))}
                        </ul>
                      )}
                      {block && <p className="warn small">{block.reason}</p>}
                    </div>
                    <button
                      disabled={pending !== null || block !== null}
                      onClick={() => void send(key, "card.respond", { cardId: card.cardId, optionId: o.id })}
                    >
                      {pending === key ? "Enviando…" : "Escolher"}
                    </button>
                  </li>
                );
              })}
            </ul>
          </li>
        ))}
      </ul>

      {myProjects.length > 0 && (
        <>
          <h3>Suas obras em andamento</h3>
          <ul className="projects">
            {myProjects.map((p) => (
              <li key={p.projectId}>
                <div>
                  <strong>{p.title}</strong> · {REGION_LABELS[p.region]}
                  <p className="muted small">
                    Reservado: {formatCredits(p.costCents)} créditos · conclusão em {describeGameTime(p.completesAtGameTimeMs).label}
                  </p>
                </div>
                <button
                  disabled={pending !== null}
                  onClick={() => void send(p.projectId, "project.cancel", { projectId: p.projectId })}
                  title="Devolve a verba ainda reservada, descontada a multa prevista na carta"
                >
                  {pending === p.projectId ? "Cancelando…" : "Cancelar obra"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
