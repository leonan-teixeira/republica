import { AGENTS, CABINET, ECONOMY, GAME_MONTH_MS, TAXES, toCents } from "@republica/config";
import { getCard } from "@republica/content";
import { FINAL_STAGES, GOVERNOR_REGION, MINISTRIES, PROPOSER_OFFICES, REGION_IDS, SECTORS, TECH_NOMINATION, isGovernor, type CardOption } from "@republica/contracts";
import { cabinetOf, effectiveOpposition } from "./cabinet";
import { regionalTaxesOf } from "./governors";
import { taxesOf } from "./taxes";
import { appendEvents, processCommand, type CommandRegistry, type EventDraft, type MatchState } from "./pipeline";
import { officeOf, type CardInstance, type WorldState } from "./world";

/**
 * Agentes virtuais (03-ARQUITETURA, seção 11; 01-GAME-DESIGN, seção 11).
 *
 * Depois de 60 segundos reais de ausência com o relógio andando, um agente assume o cargo do
 * jogador desconectado. Regras simples e explicáveis: prioriza prazos, respeita o orçamento, não
 * consulta segredo de ninguém, não propõe leis (só bots propõem, ver `botProposal`), não aceita proposta clandestina e não faz promessa.
 * Usa o mesmo pipeline de comandos dos humanos, com o jogador como autor.
 */

// ---------------------------------------------------------------- ausência

/** Soma o tempo real de ausência de quem está desconectado com o relógio andando; passou do limite, o agente assume. */
export function trackAbsence(before: MatchState, after: MatchState, realDeltaMs: number): MatchState {
  // Relógio parado (pausa, ninguém conectado): o tempo real não conta como ausência de jogo.
  if (before.clock.paused || !(realDeltaMs > 0)) return after;
  let state = after;
  const offline = { ...state.offlineMs };
  const agents = { ...state.agents };
  const drafts: EventDraft[] = [];
  for (const id of Object.keys(state.world.characters).sort()) {
    if (state.connectedHumans.includes(id) || agents[id]) continue;
    offline[id] = (offline[id] ?? 0) + realDeltaMs;
    if ((offline[id] as number) >= AGENTS.takeoverAfterRealSeconds * 1000) {
      agents[id] = true;
      const office = officeOf(state.world, id);
      drafts.push({
        type: "agent.took_over",
        visibility: "PUBLIC",
        payload: { participantId: id, office },
      });
      drafts.push({
        type: "feed.created",
        visibility: "PUBLIC",
        payload: {
          category: "ANNOUNCEMENT",
          text: "Um agente virtual assumiu temporariamente um cargo cujo jogador está desconectado. Ele cuida só do essencial e devolve o controle na volta.",
          source: { type: "agent", id },
        },
      });
    }
  }
  state = { ...state, offlineMs: offline, agents };
  return drafts.length > 0 ? appendEvents(state, drafts) : state;
}

/** Reconexão: o jogador retoma o cargo. O que o agente já fez permanece. */
export function releaseAgent(state: MatchState, participantId: string): MatchState {
  const offline = { ...state.offlineMs, [participantId]: 0 };
  // Bot nunca devolve o cargo (e não tem como se conectar, mas a regra fica explícita).
  if (state.bots?.[participantId]) return state;
  if (!state.agents[participantId]) return { ...state, offlineMs: offline };
  const agents = { ...state.agents };
  delete agents[participantId];
  return appendEvents({ ...state, offlineMs: offline, agents }, [
    { type: "agent.released", visibility: "PUBLIC", payload: { participantId, office: officeOf(state.world, participantId) } },
    {
      type: "feed.created",
      visibility: "PUBLIC",
      payload: { category: "ANNOUNCEMENT", text: "Um jogador voltou e retomou o cargo que estava com um agente virtual.", source: { type: "agent", id: participantId } },
    },
  ]);
}

// ---------------------------------------------------------------- decisões

interface Decision {
  type: string;
  payload: unknown;
  /** Texto para o jogador ler quando voltar. */
  summary: string;
}

/** O agente só escolhe o que não piora nada: nada de acordo rompido, indicador pior, confiança ou serviço em queda. */
const harmful = (o: CardOption): boolean =>
  o.effects.some((e) => {
    switch (e.type) {
      case "AGREEMENT":
        return e.bonus < 0;
      case "NATIONAL_INDICATOR":
        return e.indicator === "costOfLiving" ? e.value > 0 : e.value < 0;
      case "TRUST":
      case "INFLUENCE":
      case "REGIONAL_SERVICES":
        return e.value < 0;
      default:
        return false;
    }
  });

/** Opção segura e acessível, ou null: não vale gastar o que sobra da reserva nem a influência guardada. */
function chooseOption(w: WorldState, card: CardInstance): { option: CardOption; summary: string } | null {
  const def = getCard(card.definitionId);
  const ch = w.characters[card.recipientParticipantId];
  if (!ch) return null;
  const seat = w.offices[card.recipientOffice];
  const reserve = toCents(AGENTS.treasuryReserveCredits);

  if (def.category === "SCHEME") {
    const refuse = def.options.find((o) => o.scheme === "REFUSE");
    return refuse ? { option: refuse, summary: `recusou a oferta reservada "${def.title}"` } : null;
  }
  for (const o of def.options) {
    if (o.scheme) continue;
    const cost = toCents(o.publicCost);
    const isCrisis = def.category === "CRISIS";
    // Crise tem prioridade e pode usar a reserva; o resto só gasta o que passa dela.
    if (cost > 0 && w.treasury - cost < (isCrisis ? 0 : reserve)) continue;
    if (o.requiresWorkSlot && seat.busySlots >= ECONOMY.workSlotsPerOffice) continue;
    if ((o.influenceCost ?? 0) > 0 && ch.influence - (o.influenceCost ?? 0) < AGENTS.influenceReserve) continue;
    if (harmful(o)) continue;
    // Só age quando a opção faz alguma coisa; "deixar passar" é o mesmo que deixar expirar.
    if (o.effects.length === 0 && !o.durationMonths && cost === 0) continue;
    return { option: o, summary: `escolheu "${o.label}" em "${def.title}"` };
  }
  return null;
}

/**
 * Só bots (vagas preenchidas no lobby) protocolam projetos; o agente de jogador ausente não.
 * Ritmo: um a cada `botProposeEveryMonths` meses, escalonado entre os bots, e no máximo um aberto por bot.
 * Escolha determinística: região com pior serviço público, setor em rodízio, o maior investimento
 * que não deixa o tesouro abaixo da reserva, duração de 6 meses.
 */
function botProposal(state: MatchState, pid: string): Decision | null {
  const w = state.world;
  const office = officeOf(w, pid);
  if (!office || !PROPOSER_OFFICES.includes(office)) return null;
  if (Object.values(w.bills).some((b) => b.authorParticipantId === pid && !FINAL_STAGES.includes(b.stage))) return null;

  const every = AGENTS.botProposeEveryMonths;
  const month = Math.floor(state.clock.gameTimeMs / GAME_MONTH_MS);
  const botIds = Object.keys(state.bots ?? {}).sort();
  const botIndex = botIds.indexOf(pid);
  const offset = (botIndex + 1) % every;
  if (month % every !== offset) return null;

  const reserve = toCents(AGENTS.treasuryReserveCredits);
  const investment = ([10, 5] as const).find((v) => w.treasury - toCents(v) >= reserve);
  if (investment === undefined) return null;
  // Setor e desempate de região giram por bot e por rodada, para não repetir o mesmo projeto.
  const round = Math.floor(month / every);
  const sector = SECTORS[(round + botIndex) % SECTORS.length]!;
  const n = REGION_IDS.length;
  const turn = (r: (typeof REGION_IDS)[number]) => (((REGION_IDS.indexOf(r) - botIndex - round) % n) + n) % n;
  const open = Object.values(w.bills).filter((b) => !FINAL_STAGES.includes(b.stage));
  const region = [...REGION_IDS]
    .filter((r) => !open.some((b) => b.sector === sector && b.regionId === r))
    .sort((a, b) => w.regions[a].publicServices - w.regions[b].publicServices || turn(a) - turn(b))[0];
  if (!region) return null;
  return {
    type: "bill.propose",
    payload: { sector, region, investment, durationMonths: 6 },
    summary: `protocolou um projeto de ${investment} créditos`,
  };
}

/**
 * Só bots mexem em impostos e no caixa regional (política, não "o essencial" do agente de ausente).
 * Presidência: sobe o imposto de renda com o tesouro apertado e volta ao neutro com folga.
 * Governador: investe o caixa da região assim que junta 2 créditos.
 */
function botTaxDecisions(state: MatchState, pid: string): Decision[] {
  const w = state.world;
  const office = officeOf(w, pid);
  const out: Decision[] = [];
  if (office === "PRESIDENT") {
    const t = taxesOf(w);
    const last = t.changedAtMs.INCOME;
    const ready = last === undefined || state.clock.gameTimeMs - last >= TAXES.changeCooldownMonths * GAME_MONTH_MS;
    const tight = w.treasury < toCents(AGENTS.treasuryReserveCredits * 0.75);
    const loose = w.treasury > toCents(AGENTS.treasuryReserveCredits * 3);
    if (ready && tight && t.levels.INCOME < TAXES.defaultLevel + 1) {
      out.push({ type: "tax.set", payload: { tax: "INCOME", level: TAXES.defaultLevel + 1 }, summary: "subiu o imposto de renda com o tesouro apertado" });
    } else if (ready && loose && t.levels.INCOME > TAXES.defaultLevel) {
      out.push({ type: "tax.set", payload: { tax: "INCOME", level: TAXES.defaultLevel }, summary: "voltou o imposto de renda ao nível moderado" });
    }
  }
  if (isGovernor(office)) {
    const cash = regionalTaxesOf(w)[GOVERNOR_REGION[office]].treasury;
    const credits = Math.min(TAXES.state.maxInvestCredits, Math.floor(cash / 100));
    if (credits >= 2) out.push({ type: "governor.invest", payload: { credits }, summary: `investiu ${credits} créditos do caixa regional em serviços` });
  }
  return out;
}

const BOT_MINISTER_NAMES = ["Helena Prado", "Otávio Reis", "Marta Lins", "Caio Fontes", "Irene Bastos", "Jonas Leal", "Lúcia Mota", "Rui Albuquerque"];

/**
 * Ministérios, só para bots. Membro de partido indica um nome para o primeiro ministério vago
 * sem indicação do seu partido. Presidência nomeia um por vez, se a influência deixa folga:
 * prefere indicação de partido da base, depois qualquer indicação, por fim o técnico.
 */
function botCabinetDecisions(state: MatchState, pid: string): Decision[] {
  const w = state.world;
  const c = cabinetOf(w);
  const vacant = MINISTRIES.filter((m) => c.ministers[m] === null);
  if (vacant.length === 0) return [];
  const out: Decision[] = [];
  const partyId = w.characters[pid]?.partyId;
  if (partyId && w.parties?.[partyId]) {
    const target = vacant.find((m) => !c.nominations.some((n) => n.partyId === partyId && n.ministry === m));
    if (target) {
      const name = BOT_MINISTER_NAMES[(c.counter + MINISTRIES.indexOf(target)) % BOT_MINISTER_NAMES.length]!;
      out.push({ type: "minister.nominate", payload: { ministry: target, name }, summary: `indicou ${name} para um ministério` });
    }
  }
  // Ritmo: espera o primeiro mês (para jogadores indicarem) e nomeia no máximo um por mês.
  const lastChange = Math.max(-Infinity, ...Object.values(c.changedAtMs));
  const paced = state.clock.gameTimeMs >= GAME_MONTH_MS && state.clock.gameTimeMs - lastChange >= GAME_MONTH_MS;
  if (officeOf(w, pid) === "PRESIDENT" && paced) {
    const influence = w.characters[pid]!.influence;
    for (const m of vacant) {
      const last = c.changedAtMs[m];
      if (last !== undefined && state.clock.gameTimeMs - last < CABINET.changeCooldownMonths * GAME_MONTH_MS) continue;
      const options = c.nominations.filter((n) => n.ministry === m);
      const base = options.find((n) => effectiveOpposition(w, n.partyId) === false) ?? options[0];
      if (base && influence - CABINET.appointCost.party >= AGENTS.influenceReserve) {
        out.push({ type: "minister.appoint", payload: { ministry: m, nominationId: base.id }, summary: `nomeou ${base.name} para um ministério` });
        break;
      }
      if (!base && influence - CABINET.appointCost.tech >= AGENTS.influenceReserve * 2) {
        out.push({ type: "minister.appoint", payload: { ministry: m, nominationId: TECH_NOMINATION }, summary: "nomeou um técnico para um ministério" });
        break;
      }
    }
  }
  return out;
}

/** Decisões pendentes do agente que age em nome de `pid`, em ordem de prazo. */
export function agentDecisions(state: MatchState, pid: string): Decision[] {
  const w = state.world;
  const now = state.clock.gameTimeMs;
  const out: Decision[] = [];
  const lead = AGENTS.deadlineLeadMonths * GAME_MONTH_MS;

  const cards = Object.values(w.cards)
    .filter((c) => c.recipientParticipantId === pid && c.status === "PENDING")
    .sort((a, b) => a.expiresAtMs - b.expiresAtMs);
  for (const card of cards) {
    const def = getCard(card.definitionId);
    // Prazo primeiro: age perto do vencimento para o jogador que volta ainda poder decidir; crise não espera.
    if (def.category !== "CRISIS" && card.expiresAtMs - now > lead) continue;
    const pick = chooseOption(w, card);
    if (pick) out.push({ type: "card.respond", payload: { cardId: card.id, optionId: pick.option.id }, summary: pick.summary });
  }

  const office = officeOf(w, pid);
  const bills = Object.values(w.bills);
  const isBot = state.bots?.[pid] === true;
  if (office === "CHAMBER" || office === "SENATE") {
    const stage = office === "CHAMBER" ? "CHAMBER_AGENDA" : "SENATE_REVIEW";
    const busy = bills.some((b) => b.vote?.house === office);
    for (const b of bills) {
      if (busy) break;
      if (b.stage !== stage) continue;
      // Bot pauta na hora (ninguém vai voltar para decidir). Agente de ausente pauta só perto do
      // arquivamento, para o jogador que volta ainda decidir.
      const due = state.scheduler.events.find((e) => e.id === b.deadlineEventId && e.status === "PENDING")?.dueAtGameTimeMs;
      if (isBot || (due !== undefined && due - now <= lead / 2)) {
        const why = isBot ? "" : " antes do prazo de arquivamento";
        out.push({ type: "bill.schedule", payload: { billId: b.id }, summary: `pautou o projeto "${b.title}"${why}` });
        break;
      }
    }
  }
  if (isBot) {
    const proposal = botProposal(state, pid);
    if (proposal) out.push(proposal);
    out.push(...botTaxDecisions(state, pid));
    out.push(...botCabinetDecisions(state, pid));
  }
  if (office === "PRESIDENT") {
    for (const b of bills) {
      if (b.stage === "AWAITING_SANCTION" && b.investment <= w.treasury) out.push({ type: "bill.sanction", payload: { billId: b.id }, summary: `sancionou o projeto "${b.title}"` });
    }
  }
  if (w.continuation && !(pid in w.continuation.votes)) {
    out.push({ type: "continuation.vote", payload: { end: false }, summary: "votou por continuar a sessão" });
  }
  return out;
}

/**
 * Executa as decisões dos agentes pelo mesmo pipeline dos humanos. Chamado pela sala depois de cada
 * avanço do tempo. Relógio pausado: nada acontece.
 */
export function applyAgents(start: MatchState, registry: CommandRegistry): MatchState {
  if (start.status !== "ACTIVE" || start.clock.paused) return start;
  let state = start;
  for (const pid of Object.keys(state.agents).sort()) {
    if (!state.agents[pid]) continue;
    let done = 0;
    for (const d of agentDecisions(state, pid)) {
      if (done >= AGENTS.maxCommandsPerPass) break;
      const seq = state.agentSeq + 1;
      const run = processCommand(
        { ...state, agentSeq: seq },
        pid,
        { commandId: `agent-${String(seq).padStart(8, "0")}`, matchId: state.matchId, type: d.type, payload: d.payload },
        registry,
      );
      state = run.state;
      done++;
      if (run.result.accepted) {
        state = appendEvents(state, [
          { type: "agent.acted", visibility: "PARTICIPANT", audienceIds: [pid], payload: { commandType: d.type, summary: `O agente virtual ${d.summary}.` } },
        ]);
      }
    }
  }
  return state;
}
