import { useMemo, useState } from "react";
import { CABINET, GAME_MONTH_MS } from "@republica/config";
import {
  COMPETENCE_LABELS,
  MINISTRIES,
  MINISTRY_EFFECTS,
  MINISTRY_LABELS,
  TECH_NOMINATION,
  type CommandResult,
  type GameEvent,
  type Ministry,
  type Office,
} from "@republica/contracts";
import { selectCabinet } from "../lib/cabinet";

interface Props {
  events: readonly GameEvent[];
  office: Office | null;
  myParty: { id: string; sigla: string } | null;
  myInfluence: number | null;
  gameTimeMs: number;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
}

/** Ministérios: partidos indicam, a Presidência nomeia, troca e demite. Tudo é público. */
export function Ministries({ events, office, myParty, myInfluence, gameTimeMs, onCommand }: Props) {
  const cabinet = useMemo(() => selectCabinet(events), [events]);
  const [busy, setBusy] = useState(false);
  const [ministry, setMinistry] = useState<Ministry>("SAUDE");
  const [name, setName] = useState("");
  const president = office === "PRESIDENT";
  const send = async (type: string, payload: unknown) => {
    setBusy(true);
    try {
      return await onCommand(type, payload);
    } finally {
      setBusy(false);
    }
  };
  const waitLeft = (m: Ministry) => {
    const t = cabinet.changedAtGameTimeMs[m];
    if (t === undefined) return 0;
    const left = t + CABINET.changeCooldownMonths * GAME_MONTH_MS - gameTimeMs;
    return left > 0 ? Math.ceil(left / GAME_MONTH_MS) : 0;
  };

  return (
    <section className="card ministries">
      <h2>Ministérios</h2>
      <p className="muted small">
        Partidos indicam nomes; a Presidência nomeia ({CABINET.appointCost.party} de influência por indicado, {CABINET.appointCost.tech} por técnico sem
        partido, que é mais competente), troca e demite ({CABINET.dismissCost}). Partido com ministro vira base do governo, ganha influência e apoio
        nas bancadas; se o ministro cai, seus membros perdem {CABINET.dismissPartyPenalty} de influência.
      </p>
      <ul className="plain ministry-list">
        {MINISTRIES.map((m) => {
          const current = cabinet.ministers[m];
          const options = cabinet.nominations.filter((n) => n.ministry === m);
          const wait = waitLeft(m);
          const extra = current ? CABINET.dismissCost : 0;
          const canPay = (cost: number) => myInfluence !== null && myInfluence >= cost + extra;
          return (
            <li key={m}>
              <div className="ministry-head">
                <strong>{MINISTRY_LABELS[m]}</strong>
                {current ? (
                  <span>
                    {current.name}
                    {current.sigla ? <span className="chip chip-governing">{current.sigla}</span> : <span className="muted small"> · sem partido</span>}
                    <span className="muted small"> · {COMPETENCE_LABELS[current.competence]}</span>
                  </span>
                ) : (
                  <span className="muted">vago</span>
                )}
              </div>
              <p className="muted small">{MINISTRY_EFFECTS[m]}</p>
              {options.length > 0 && (
                <p className="small">
                  Indicações: {options.map((o) => `${o.name} (${o.sigla})`).join(", ")}
                </p>
              )}
              {president && (
                <div className="choices">
                  {options.map((o) => (
                    <button
                      key={o.id}
                      className="choice"
                      disabled={busy || wait > 0 || !canPay(CABINET.appointCost.party)}
                      onClick={() => void send("minister.appoint", { ministry: m, nominationId: o.id })}
                    >
                      Nomear {o.name} ({CABINET.appointCost.party + extra})
                    </button>
                  ))}
                  <button
                    className="choice"
                    disabled={busy || wait > 0 || !canPay(CABINET.appointCost.tech)}
                    onClick={() => void send("minister.appoint", { ministry: m, nominationId: TECH_NOMINATION })}
                  >
                    Nomear técnico ({CABINET.appointCost.tech + extra})
                  </button>
                  {current && (
                    <button className="choice" disabled={busy || wait > 0 || (myInfluence ?? 0) < CABINET.dismissCost} onClick={() => void send("minister.dismiss", { ministry: m })}>
                      Demitir ({CABINET.dismissCost})
                    </button>
                  )}
                  {wait > 0 && <span className="muted small">Mudou há pouco: espere {wait} {wait === 1 ? "mês" : "meses"}.</span>}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {myParty ? (
        <form
          className="party-form nominate"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = name.trim();
            if (clean.length < 3) return;
            void send("minister.nominate", { ministry, name: clean }).then((r) => r?.accepted && setName(""));
          }}
        >
          <h3>Indicar pelo {myParty.sigla}</h3>
          <label className="small">
            Ministério
            <select value={ministry} onChange={(e) => setMinistry(e.target.value as Ministry)}>
              {MINISTRIES.map((m) => (
                <option key={m} value={m}>
                  {MINISTRY_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
          <label className="small">
            Nome do indicado (fictício)
            <input value={name} maxLength={30} placeholder="ex.: Helena Prado" onChange={(e) => setName(e.target.value)} />
          </label>
          <button className="secondary" type="submit" disabled={busy || name.trim().length < 3}>
            Indicar
          </button>
          <p className="muted small">Uma indicação por partido em cada ministério; indicar de novo substitui a anterior.</p>
        </form>
      ) : (
        <p className="muted small">Sem partido, você não indica ministros.</p>
      )}
    </section>
  );
}
