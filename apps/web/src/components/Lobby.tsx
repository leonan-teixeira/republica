import type { RoomView } from "../useGame";

interface Props {
  room: RoomView;
  participantId: string;
  onStart: () => void;
  onLeave: () => void;
}

export function Lobby({ room, participantId, onStart, onLeave }: Props) {
  const isOwner = room.ownerParticipantId === participantId;
  const count = room.participants.length;
  const missing = Math.max(0, room.minHumans - count);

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
              <span className={p.connected ? "dot on" : "dot"} aria-hidden="true" />
              <span>
                {p.displayName}
                {p.id === participantId && " (você)"}
                {p.id === room.ownerParticipantId && " · anfitrião"}
              </span>
              <span className="muted small">{p.connected ? "conectado" : "desconectado"}</span>
            </li>
          ))}
        </ul>

        {isOwner ? (
          <>
            <button className="primary" disabled={missing > 0} onClick={onStart}>
              Iniciar partida
            </button>
            {missing > 0 && (
              <p className="muted">
                Faltam {missing} {missing === 1 ? "jogador" : "jogadores"} para começar.
              </p>
            )}
            {count === 4 && <p className="muted">Com 4 pessoas, os dois ministérios ficam com agentes do governo.</p>}
          </>
        ) : (
          <p className="muted">Aguardando o anfitrião iniciar a partida.</p>
        )}
      </section>

      <button className="link" onClick={onLeave}>
        Sair da sala
      </button>
    </main>
  );
}
