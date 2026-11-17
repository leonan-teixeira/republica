import { useMemo } from "react";
import { GameScreen } from "./components/GameScreen";
import { Home } from "./components/Home";
import { Lobby } from "./components/Lobby";
import { useGame } from "./useGame";

export function App() {
  const g = useGame();
  const feedback = useMemo(() => ({ submit: g.submitFeedback, load: g.loadFeedback }), [g.submitFeedback, g.loadFeedback]);

  return (
    <div className="app">
      {g.connection === "offline" && (
        <div className="banner" role="status">
          Conexão perdida. Tentando reconectar…
        </div>
      )}
      {g.error && (
        <div className="banner banner-error toast" role="alert">
          <span>{g.error}</span>
          <button className="link" onClick={g.dismissError} aria-label="Fechar aviso">
            fechar
          </button>
        </div>
      )}
      {!g.room || !g.session ? (
        <Home connecting={g.connection === "connecting"} onCreate={g.createRoom} onJoin={g.joinRoom} />
      ) : (g.room.status === "ACTIVE" || g.room.status === "ENDED") && g.game.matchId ? (
        <GameScreen
          game={g.game}
          room={g.room}
          participantId={g.session.participantId}
          onCommand={g.sendCommand}
          chat={g.chat}
          onChat={g.sendChat}
          connection={g.connection}
          onLeave={g.leave}
          feedback={feedback}
        />
      ) : (
        <Lobby room={g.room} participantId={g.session.participantId} onStart={g.startMatch} onAddBot={g.addBot} onRemoveBot={g.removeBot}
          onLeave={g.leave}
          onCreateParty={g.createParty}
          onJoinParty={g.joinParty}
          onLeaveParty={g.leaveParty}
        />
      )}
    </div>
  );
}
