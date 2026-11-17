import { useEffect, useMemo, useState } from "react";
import { MINISTRY_OFFICES, type CommandResult } from "@republica/contracts";
import { describeGameTime, interpolateGameTime } from "../lib/calendar";
import type { ClientGame } from "../lib/gameState";
import { OFFICE_INFO, selectFeed, selectMyOffice, selectOffices } from "../lib/selectors";
import { formatCredits, selectWorld } from "../lib/world";
import { buildAlerts } from "../lib/alerts";
import { selectElection } from "../lib/election";
import { selectBills } from "../lib/legislation";
import { selectPopulation } from "../lib/population";
import { selectSession } from "../lib/session";
import type { ChatMessage, RoomView } from "../useGame";
import { Cabinet } from "./Cabinet";
import { AlertsBar } from "./AlertsBar";
import { Agenda } from "./Agenda";
import { Chat } from "./Chat";
import { Continuation } from "./Continuation";
import { Feedback, type FeedbackApi } from "./Feedback";
import { FinalSummary } from "./FinalSummary";
import { Congress } from "./Congress";
import { Election } from "./Election";
import { Integrity } from "./Integrity";
import { Opinion } from "./Opinion";
import { Taxes } from "./Taxes";
import { Ministries } from "./Ministries";
import { LiveToasts, PlayerStrip } from "./PlayerStrip";
import { Tutorial } from "./Tutorial";
import { WorldMap } from "./WorldMap";

interface Props {
  game: ClientGame;
  room: RoomView;
  participantId: string;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
  chat: ChatMessage[];
  onChat: (text: string) => Promise<boolean>;
  connection?: "connecting" | "online" | "offline";
  onLeave: () => void;
  feedback: FeedbackApi;
}

/** Hora local só para animar o calendário; não decide nada. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const id = setInterval(() => setNow(performance.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function GameScreen({ game, room, participantId, onCommand, chat, onChat, connection, onLeave, feedback }: Props) {
  const now = useNow(250);
  const names = useMemo(() => new Map(room.participants.map((p) => [p.id, p])), [room.participants]);
  const nameOf = (id: string) => names.get(id)?.displayName ?? "Jogador";
  const partyOf = (id: string) => room.parties?.find((p) => p.id === names.get(id)?.partyId) ?? null;

  const seats = useMemo(() => selectOffices(game.events), [game.events]);
  const world = useMemo(() => selectWorld(game.events), [game.events]);
  const myOffice = selectMyOffice(seats, participantId);
  const feed = useMemo(() => selectFeed(game.events, nameOf), [game.events, names]); // eslint-disable-line react-hooks/exhaustive-deps

  const clock = game.clock;
  const gameTime = clock ? interpolateGameTime(clock, game.clockReceivedAt, now) : 0;
  const date = describeGameTime(gameTime);
  const paused = clock?.paused ?? false;
  const [voting, setVoting] = useState(false);

  const session = useMemo(() => selectSession(game.events), [game.events]);
  const election = useMemo(() => selectElection(game.events), [game.events]);
  const population = useMemo(() => selectPopulation(game.events), [game.events]);
  const bills = useMemo(() => selectBills(game.events, nameOf), [game.events, names]); // eslint-disable-line react-hooks/exhaustive-deps
  const myApproval = population.latest?.characters.find((c) => c.participantId === participantId)?.approval ?? null;
  const termEndMs = date.term * 48 * 30 * 24 * 60 * 60 * 1000;
  const alerts = buildAlerts(game.events, world, participantId, gameTime, paused, termEndMs);
  const answeredAny = game.events.some((e) => e.type === "card.responded");

  const votePause = async () => {
    setVoting(true);
    try {
      await onCommand("pause.vote", { pause: !paused });
    } finally {
      setVoting(false);
    }
  };

  if (session.ended) {
    return <FinalSummary ended={session.ended} participantId={participantId} nameOf={nameOf} onLeave={onLeave} feedback={feedback} />;
  }

  return (
    <div className="game">
      <header className="topbar">
        <div>
          <p className="muted small">Hoje</p>
          <p className="date" aria-live="off">
            {date.label}
          </p>
        </div>
        <div className="term">
          <div
            className="bar"
            role="progressbar"
            aria-label="Progresso do mandato"
            aria-valuemin={0}
            aria-valuemax={48}
            aria-valuenow={date.elapsedMonths}
          >
            <span style={{ width: `${Math.round(date.termProgress * 100)}%` }} />
          </div>
          <p className="muted small">
            Mandato {date.term}: faltam {date.monthsRemaining} {date.monthsRemaining === 1 ? "mês" : "meses"}
          </p>
        </div>
        <div className="treasury">
          <p className="muted small">Tesouro</p>
          <p className="money">{formatCredits(world.treasuryCents)}</p>
          <p className="muted small">
            créditos livres{world.reservedCents > 0 ? ` · ${formatCredits(world.reservedCents)} reservados` : ""}
          </p>
        </div>
        <div className="approval">
          <p className="muted small">Sua aprovação</p>
          <p className="money">{myApproval !== null ? `${myApproval.toFixed(1).replace(".", ",")}%` : "-"}</p>
          <p className="muted small">pesquisa mensal</p>
        </div>
        <div className="controls">
          {connection === "offline" && <span className="chip chip-paused">Reconectando…</span>}
          <span className={paused ? "chip chip-paused" : "chip chip-running"}>{paused ? "Pausado" : "Em andamento"}</span>
          <button onClick={() => void votePause()} disabled={voting}>
            {paused ? "Votar para retomar" : "Votar para pausar"}
          </button>
        </div>
      </header>
      <PlayerStrip events={game.events} room={room} participantId={participantId} officeOf={(id) => selectMyOffice(seats, id)} gameTimeMs={gameTime} />
      <LiveToasts events={game.events} room={room} participantId={participantId} officeOf={(id) => selectMyOffice(seats, id)} />
      <AlertsBar alerts={alerts} />
      <Tutorial
        context={{
          office: myOffice,
          pendingCards: world.pendingCards.length,
          answeredAny,
          billsCount: bills.length,
          monthsToElection: date.monthsRemaining,
          electionPhase: election.phase,
          ended: false,
        }}
      />
      <p className="muted small hint">
        Pausar e retomar exigem a maioria dos jogadores conectados. Sem ninguém conectado, o jogo pausa sozinho.
      </p>

      <div className="columns">
        <Cabinet office={myOffice} participantId={participantId} world={world} onCommand={onCommand} />
        <Agenda events={game.events} world={world} office={myOffice} participantId={participantId} gameTimeMs={gameTime} nameOf={nameOf} />

        <div className="stack">
          <Congress
            events={game.events}
            office={myOffice}
            participantId={participantId}
            treasuryCents={world.treasuryCents}
            nameOf={nameOf}
            onCommand={onCommand}
          />
          <Taxes events={game.events} office={myOffice} gameTimeMs={gameTime} onCommand={onCommand} />
          <Ministries
            events={game.events}
            office={myOffice}
            myParty={partyOf(participantId)}
            myInfluence={world.resources?.influence ?? null}
            gameTimeMs={gameTime}
            onCommand={onCommand}
          />
          <Election events={game.events} gameTimeMs={gameTime} participantId={participantId} nameOf={nameOf} onCommand={onCommand} />
          <Integrity events={game.events} office={myOffice} participantId={participantId} nameOf={nameOf} onCommand={onCommand} />
          <Opinion
            events={game.events}
            world={world}
            participantId={participantId}
            officeOf={(id) => selectMyOffice(seats, id)}
            nameOf={nameOf}
            onCommand={onCommand}
          />
          <Continuation session={session} participantId={participantId} humans={room.participants.length} nameOf={nameOf} onCommand={onCommand} />
          <WorldMap world={world} events={game.events} participantId={participantId} />

          <section className="card">
            <h2>Governo</h2>
            <ul className="seats">
              {seats.filter((s) => !MINISTRY_OFFICES.includes(s.office)).map((s) => {
                const human = s.occupant.kind === "HUMAN" ? s.occupant : null;
                const mine = human?.participantId === participantId;
                const bot = human ? names.get(human.participantId)?.bot === true : false;
                const connected = human ? bot || (names.get(human.participantId)?.connected ?? false) : true;
                return (
                  <li key={s.office} className={mine ? "mine" : undefined}>
                    <span className="seat-office">{OFFICE_INFO[s.office].label}</span>
                    <span className="seat-who">
                      {human ? (
                        <>
                          <span className={connected ? "dot on" : "dot"} aria-hidden="true" />
                          {mine ? "Você" : nameOf(human.participantId)}
                          {partyOf(human.participantId) && (
                            <span className={partyOf(human.participantId)!.opposition ? "chip chip-opposition" : "chip chip-governing"}>
                              {partyOf(human.participantId)!.sigla}
                            </span>
                          )}
                          {!connected && <span className="muted small"> · desconectado</span>}
                        </>
                      ) : (
                        <span className="muted">Agente do governo</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <Chat messages={chat} participantId={participantId} onSend={onChat} />

        <section className="card feed">
          <h2>Notícias</h2>
          {feed.length === 0 ? (
            <p className="muted">Nada ainda.</p>
          ) : (
            <ul>
              {feed.map((f) => (
                <li key={f.sequence}>
                  <span className="muted small">{describeGameTime(f.gameTimeMs).label}</span>
                  <span>{f.text}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <Feedback api={feedback} />

      <button className="link" onClick={onLeave}>
        Sair da partida
      </button>
    </div>
  );
}
