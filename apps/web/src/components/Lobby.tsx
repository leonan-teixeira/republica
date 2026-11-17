import type { RoomView } from "../useGame";

interface Props {
  room: RoomView;
  participantId: string;
  onStart: () => void;
  onAddBot: () => void;
  onRemoveBot: (participantId: string) => void;
  onLeave: () => void;
}

export function Lobby({ room, participantId, onStart, onAddBot, onRemoveBot, onLeave }: Props) {
  const isOwner = room.ownerParticipantId === participantId;
  const count = room.participants.length;
  const missing = Math.max(0, room.minHumans - count);
  const full = count >= room.maxHumans;
  const hasBots = room.participants.some((p) => p.bot);

  return (
    <main className="lobby">
      <header>
        <p className="muted">Código da sala</p>
        <p className="room-code" aria-label={`Código da sala ${room.code}`}>
          {room.code}
        </p>
        <p className="muted">Passe o código para os outros jogadores.</p>
      </header>

      <section className="card">
        <h2>
          Jogadores ({count}/{room.maxHumans})
        </h2>
        <ul className="people">
          {room.participants.map((p) => (
            <li key={p.id}>
              <span className={p.bot || p.connected ? "dot on" : "dot"} aria-hidden="true" />
              <span>
                {p.displayName}
                {p.id === participantId && " (você)"}
                {p.id === room.ownerParticipantId && " · anfitrião"}
              </span>
              {p.bot ? (
                isOwner ? (
                  <button className="link small" onClick={() => onRemoveBot(p.id)} aria-label={`Remover ${p.displayName}`}>
                    remover
                  </button>
                ) : (
                  <span className="muted small">bot</span>
                )
              ) : (
                <span className="muted small">{p.connected ? "conectado" : "desconectado"}</span>
              )}
            </li>
          ))}
        </ul>

        {isOwner ? (
          <>
            <button className="primary" disabled={missing > 0} onClick={onStart}>
              Iniciar partida
            </button>
            {!full && (
              <button className="secondary" onClick={onAddBot}>
                Adicionar bot
              </button>
            )}
            {missing > 0 && (
              <p className="muted">
                Faltam {missing} {missing === 1 ? "jogador" : "jogadores"} para começar. Chame amigos ou adicione bots.
              </p>
            )}
            {count === 4 && <p className="muted">Com 4 pessoas, os dois ministérios ficam com agentes do governo.</p>}
          </>
        ) : (
          <p className="muted">Aguardando o anfitrião iniciar a partida.</p>
        )}
        {hasBots && (
          <p className="muted small">
            Bots são jogados pelo agente virtual: respondem cartas perto do prazo, protocolam um projeto a cada poucos meses, pautam e
            sancionam o que cabe no orçamento e recusam esquemas. Não fazem campanha nem votam no fim do mandato.
          </p>
        )}
      </section>

      <button className="link" onClick={onLeave}>
        Sair da sala
      </button>
    </main>
  );
}
