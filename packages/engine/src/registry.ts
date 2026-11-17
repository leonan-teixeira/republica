import { cardRespondHandler, defaultScheduled, projectCancelHandler } from "./game";
import { deckScheduled } from "./deck";
import { electionCommands, electionScheduled } from "./election";
import { integrityCommands, integrityScheduled } from "./integrity";
import { legislationCommands, legislationScheduled } from "./legislation";
import { pauseVoteHandler } from "./pause";
import type { CommandHandler, CommandRegistry, ScheduledHandler, ScheduledRegistry } from "./pipeline";
import { sessionCommands, sessionScheduled } from "./summary";
import { populationCommands, populationScheduled, settlePromises } from "./population";
import { governorCommands } from "./governors";
import { cabinetCommands } from "./cabinet";
import { taxCommands } from "./taxes";

/**
 * Depois de qualquer comando ou evento agendado, resolve promessas cujo fato se
 * decidiu ou cujo prazo passou. Fica aqui para os produtores não precisarem
 * conhecer promessas.
 */
function settled(h: ScheduledHandler): ScheduledHandler {
  return (state, event) => {
    const out = h(state, event);
    const s = settlePromises(out.state, event.dueAtGameTimeMs);
    return { state: s.state, events: [...out.events, ...s.events] };
  };
}

function settledCommand<P>(h: CommandHandler<P>): CommandHandler<P> {
  return {
    ...h,
    handle(ctx) {
      const out = h.handle(ctx);
      if (!out.accepted) return out;
      const s = settlePromises(out.state, ctx.state.clock.gameTimeMs);
      return { accepted: true, state: s.state, events: [...out.events, ...s.events] };
    },
  };
}

const wrapCommands = (r: Record<string, CommandHandler<any>>): Record<string, CommandHandler<any>> =>
  Object.fromEntries(Object.entries(r).map(([k, h]) => [k, k === "pause.vote" ? h : settledCommand(h)]));
const wrapScheduled = (r: Record<string, ScheduledHandler>): Record<string, ScheduledHandler> =>
  Object.fromEntries(Object.entries(r).map(([k, h]) => [k, settled(h)]));

/** Comandos do jogo (04-DADOS-E-CONTRATOS, seção 4). */
export const defaultCommands: CommandRegistry = {
  "pause.vote": pauseVoteHandler,
  ...wrapCommands({
    "card.respond": cardRespondHandler,
    "project.cancel": projectCancelHandler,
    ...legislationCommands,
    ...populationCommands,
    ...integrityCommands,
    ...electionCommands,
    ...sessionCommands,
    ...taxCommands,
    ...governorCommands,
    ...cabinetCommands,
  }),
};

export const defaultScheduledHandlers: ScheduledRegistry = wrapScheduled({
  ...defaultScheduled,
  ...legislationScheduled,
  ...populationScheduled,
  ...integrityScheduled,
  ...electionScheduled,
  ...sessionScheduled,
  ...deckScheduled,
});
