import { useState } from "react";
import { SIGLA_MAX, SIGLA_MIN, type PartyView } from "@republica/contracts";
import type { RoomView } from "../useGame";

interface Props {
  room: RoomView;
  participantId: string;
  onCreate: (sigla: string, opposition: boolean) => void;
  onJoin: (partyId: string) => void;
  onLeave: () => void;
}

export const sideLabel = (p: Pick<PartyView, "opposition">) => (p.opposition ? "oposição" : "governista");

/** Partidos no lobby: criar (sigla + lado) ou entrar num existente. */
export function Parties({ room, participantId, onCreate, onJoin, onLeave }: Props) {
  const parties = room.parties ?? [];
  const mine = room.participants.find((p) => p.id === participantId)?.partyId ?? null;
  const [sigla, setSigla] = useState("");
  const [opposition, setOpposition] = useState(false);
  const membersOf = (id: string) => room.participants.filter((p) => p.partyId === id);
  const clean = sigla.trim().toUpperCase();
  const valid = clean.length >= SIGLA_MIN && clean.length <= SIGLA_MAX && /^[A-ZÀ-Ý0-9]+$/.test(clean);

  return (
    <section className="card">
      <h2>Partidos</h2>
      <p className="muted small">
        Crie um partido com uma sigla fictícia e diga se ele é de oposição, ou entre num partido já criado. Governistas ganham influência com leis
        sancionadas; a oposição ganha quando projetos de governistas caem e com denúncias. Os votos das bancadas não mudam por partido.
      </p>

      {parties.length > 0 && (
        <ul className="parties">
          {parties.map((p) => (
            <li key={p.id} className={p.id === mine ? "mine" : undefined}>
              <div>
                <strong>{p.sigla}</strong> <span className={p.opposition ? "chip chip-opposition" : "chip chip-governing"}>{sideLabel(p)}</span>
                <p className="muted small">{membersOf(p.id).map((m) => (m.id === participantId ? "você" : m.displayName)).join(", ")}</p>
              </div>
              {p.id === mine ? (
                <button className="link small" onClick={onLeave}>
                  sair
                </button>
              ) : (
                <button className="secondary small" onClick={() => onJoin(p.id)}>
                  Entrar
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form
        className="party-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          onCreate(clean, opposition);
          setSigla("");
        }}
      >
        <label className="small">
          Sigla do novo partido
          <input
            value={sigla}
            maxLength={SIGLA_MAX}
            placeholder="ex.: PRF"
            onChange={(e) => setSigla(e.target.value.toUpperCase())}
            aria-describedby="sigla-help"
          />
        </label>
        <fieldset className="side">
          <legend className="small">O partido é…</legend>
          <label className={!opposition ? "choice on" : "choice"}>
            <input type="radio" name="side" checked={!opposition} onChange={() => setOpposition(false)} /> Governista
          </label>
          <label className={opposition ? "choice on" : "choice"}>
            <input type="radio" name="side" checked={opposition} onChange={() => setOpposition(true)} /> Oposição
          </label>
        </fieldset>
        <button className="secondary" type="submit" disabled={!valid}>
          Criar e entrar
        </button>
        <p id="sigla-help" className="muted small">
          {SIGLA_MIN} a {SIGLA_MAX} letras ou números. Siglas de partidos reais não valem. Ao começar, bots sem partido se dividem entre os partidos; se faltar base ou oposição, eles fundam um partido desse lado.
        </p>
      </form>
    </section>
  );
}
