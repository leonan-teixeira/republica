import { useMemo, useState } from "react";
import { GAME_MONTH_MS, TAXES } from "@republica/config";
import {
  FEDERAL_TAXES,
  GOVERNOR_REGION,
  REGION_IDS,
  REGION_LABELS,
  TAX_EFFECT_HINTS,
  TAX_LABELS,
  TAX_LEVEL_LABELS,
  isGovernor,
  type CommandResult,
  type GameEvent,
  type Office,
} from "@republica/contracts";
import { formatCredits } from "../lib/world";
import { selectTaxes } from "../lib/taxes";

interface Props {
  events: readonly GameEvent[];
  office: Office | null;
  gameTimeMs: number;
  onCommand: (type: string, payload: unknown) => Promise<CommandResult | null>;
}

const waitLeft = (changedAt: number | null, now: number): number => {
  if (changedAt === null) return 0;
  const left = changedAt + TAXES.changeCooldownMonths * GAME_MONTH_MS - now;
  return left > 0 ? Math.ceil(left / GAME_MONTH_MS) : 0;
};

function LevelPicker({ level, disabled, onPick }: { level: number; disabled: boolean; onPick: (l: number) => void }) {
  return (
    <div className="choices">
      {TAX_LEVEL_LABELS.map((label, i) => (
        <button key={label} className={i === level ? "choice on" : "choice"} disabled={disabled || i === level} onClick={() => onPick(i)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Impostos federais (Presidência) e estaduais (Governadores). Tudo aqui é público. */
export function Taxes({ events, office, gameTimeMs, onCommand }: Props) {
  const taxes = useMemo(() => selectTaxes(events), [events]);
  const [busy, setBusy] = useState(false);
  const send = async (type: string, payload: unknown) => {
    setBusy(true);
    try {
      await onCommand(type, payload);
    } finally {
      setBusy(false);
    }
  };
  const isPresident = office === "PRESIDENT";
  const myRegion = isGovernor(office) ? GOVERNOR_REGION[office] : null;

  return (
    <section className="card taxes">
      <h2>Impostos</h2>
      <p className="muted small">
        Moderado é o ponto de partida. Subir rende mais ao tesouro e cobra um efeito todo mês; baixar alivia e rende menos. Cada imposto só muda de
        novo depois de {TAXES.changeCooldownMonths} meses.
      </p>

      <h3>Federais {isPresident ? "· você decide" : "· decide a Presidência"}</h3>
      <ul className="plain tax-list">
        {FEDERAL_TAXES.map((t) => {
          const f = taxes.federal[t];
          const wait = waitLeft(f.changedAtGameTimeMs, gameTimeMs);
          return (
            <li key={t}>
              <div>
                <strong>{TAX_LABELS[t]}</strong>: {TAX_LEVEL_LABELS[f.level]}
                <p className="muted small">{TAX_EFFECT_HINTS[t]}</p>
              </div>
              {isPresident && (
                <>
                  <LevelPicker level={f.level} disabled={busy || wait > 0} onPick={(level) => void send("tax.set", { tax: t, level })} />
                  {wait > 0 && <p className="muted small">Pode mudar de novo em {wait} {wait === 1 ? "mês" : "meses"}.</p>}
                </>
              )}
            </li>
          );
        })}
      </ul>

      <h3>Estaduais · {TAX_LABELS.STATE.toLowerCase()}</h3>
      <p className="muted small">{TAX_EFFECT_HINTS.STATE} Governos sem jogador investem o caixa sozinhos quando ele junta {TAXES.state.virtualInvestAtCredits} créditos.</p>
      <table className="table">
        <thead>
          <tr>
            <th>Região</th>
            <th>Imposto</th>
            <th>Caixa</th>
          </tr>
        </thead>
        <tbody>
          {REGION_IDS.map((r) => (
            <tr key={r} className={r === myRegion ? "mine" : undefined}>
              <td>{REGION_LABELS[r]}</td>
              <td>{TAX_LEVEL_LABELS[taxes.regions[r].level]}</td>
              <td>{formatCredits(taxes.regions[r].treasuryCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {myRegion && (
        <div className="governor-actions">
          <h3>Seu governo: {REGION_LABELS[myRegion]}</h3>
          <p className="small">Imposto estadual</p>
          <LevelPicker
            level={taxes.regions[myRegion].level}
            disabled={busy || waitLeft(taxes.regions[myRegion].changedAtGameTimeMs, gameTimeMs) > 0}
            onPick={(level) => void send("governor.tax", { level })}
          />
          <p className="small">
            Investir o caixa em serviços públicos ({TAXES.state.servicesPerCredit.toString().replace(".", ",")} ponto por crédito, crédito para você na região):
          </p>
          <div className="choices">
            {Array.from({ length: TAXES.state.maxInvestCredits }, (_, i) => i + 1).map((c) => (
              <button key={c} className="choice" disabled={busy || c * 100 > taxes.regions[myRegion].treasuryCents} onClick={() => void send("governor.invest", { credits: c })}>
                {c} crédito{c > 1 ? "s" : ""}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
