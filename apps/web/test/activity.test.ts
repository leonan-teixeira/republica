import { describe, expect, it } from "vitest";
import type { GameEvent } from "@republica/contracts";
import { activityOf, lastActivity } from "../src/lib/activity";

const MONTH = 30 * 24 * 60 * 60 * 1000;
let seq = 0;
const ev = (type: string, payload: unknown, gameTimeMs = 0, visibility: GameEvent["visibility"] = "PUBLIC"): GameEvent => ({
  id: `m:${++seq}`,
  matchId: "m",
  sequence: seq,
  gameTimeMs,
  type,
  visibility,
  audienceIds: visibility === "PUBLIC" ? [] : ["p1"],
  payload,
});

describe("atividade dos jogadores", () => {
  it("traduz ações públicas em quem fez o quê", () => {
    expect(activityOf(ev("bill.proposed", { authorParticipantId: "p1", title: "Programa X" }), null)).toMatchObject({ actorId: "p1", text: 'protocolou "Programa X"' });
    expect(activityOf(ev("tax.changed", { byParticipantId: "p2", tax: "INCOME", to: 2 }), null)!.text).toBe("mudou o imposto de renda para alto");
    expect(activityOf(ev("minister.appointed", { name: "Ana", ministry: "SAUDE" }), "p3")).toMatchObject({ actorId: "p3", text: "nomeou Ana para a Saúde" });
    expect(activityOf(ev("vote.opened", { byParticipantId: "p4", house: "SENATE" }), null)!.text).toBe("abriu votação no Senado");
  });

  it("ignora eventos privados, automáticos e sem autor jogador", () => {
    expect(activityOf(ev("bill.proposed", { authorParticipantId: "p1", title: "X" }, 0, "PARTICIPANT"), null)).toBeNull();
    expect(activityOf(ev("bill.sanctioned", { executorParticipantId: "p1", title: "X", auto: true }), null)).toBeNull();
    expect(activityOf(ev("regional.invested", { byParticipantId: null, credits: 4, region: "SUL" }), null)).toBeNull();
    expect(activityOf(ev("crisis.started", { title: "Apagão" }), null)).toBeNull();
  });

  it("guarda a última ação e conta as do último mês", () => {
    const events = [
      ev("bill.proposed", { authorParticipantId: "p1", title: "A" }, 0),
      ev("bill.proposed", { authorParticipantId: "p1", title: "B" }, 3 * MONTH),
      ev("communication.published", { authorParticipantId: "p1" }, 3.5 * MONTH),
      ev("vote.opened", { byParticipantId: "p2", house: "CHAMBER" }, 1 * MONTH),
    ];
    const { last, recent } = lastActivity(events, null, 3.6 * MONTH, MONTH);
    expect(last.get("p1")!.text).toBe("publicou um comunicado");
    expect(recent.get("p1")).toBe(2);
    expect(recent.get("p2")).toBeUndefined();
  });
});
