import { describe, expect, it } from "vitest";
import type { GameEvent } from "@republica/contracts";
import { selectElection } from "../src/lib/election";

let seq = 0;
const ev = (type: string, payload: Record<string, unknown>, visibility: GameEvent["visibility"] = "PUBLIC"): GameEvent => ({
  id: `m:${++seq}`, matchId: "m", sequence: seq, gameTimeMs: 1000, type, visibility, audienceIds: [], payload,
});

const opened = ev("election.opened", { term: 1, candidacyClosesAtGameTimeMs: 50, endsAtGameTimeMs: 99 });
const closedCandidacies = ev("election.candidacies_closed", {
  term: 1,
  races: [{ office: "SENATE", candidates: [{ kind: "HUMAN", participantId: "p1" }, { kind: "VIRTUAL", id: "virtual:SENATE:1" }] }],
});

describe("selectElection", () => {
  it("segue as fases pelos eventos", () => {
    expect(selectElection([]).phase).toBe("GOVERNMENT");
    expect(selectElection([opened]).phase).toBe("CANDIDACY");
    const campaign = selectElection([opened, closedCandidacies]);
    expect(campaign.phase).toBe("CAMPAIGN");
    expect(campaign.races[0]!.candidates).toHaveLength(2);
  });

  it("a última inscrição de cada participante vale", () => {
    const s = selectElection([opened, ev("candidacy.registered", { participantId: "p1", office: "SENATE" }), ev("candidacy.registered", { participantId: "p1", office: "COURT" })]);
    expect(s.candidacies).toEqual({ p1: "COURT" });
  });

  it("recursos de campanha vêm só do evento privado; atos públicos são contados", () => {
    expect(selectElection([opened, closedCandidacies]).myUnits).toBeNull();
    const s = selectElection([
      opened, closedCandidacies,
      ev("campaign.units", { units: 3 }, "PARTICIPANT"),
      ev("campaign.acted", { participantId: "p2", action: "MEDIA", region: null }),
      ev("campaign.acted", { participantId: "p2", action: "MEDIA", region: null }),
    ]);
    expect(s.myUnits).toBe(3);
    expect(s.actsBy).toEqual({ p2: 2 });
  });

  it("pesquisa é só estimativa; resultado e novo mandato reiniciam a fase", () => {
    const poll = ev("election.poll", { term: 1, marginPoints: 4, races: [{ office: "SENATE", estimates: [{ candidate: { kind: "VIRTUAL", id: "v" }, estimate: 100 }] }] });
    expect(selectElection([opened, closedCandidacies, poll]).latestPoll).toMatchObject({ marginPoints: 4 });
    const result = ev("election.closed", { term: 1, races: [], relaxedMatching: false });
    const started = ev("term.started", { term: 2, startedAtGameTimeMs: 99, endsAtGameTimeMs: 200 });
    const s = selectElection([opened, closedCandidacies, poll, result, started]);
    expect(s).toMatchObject({ phase: "GOVERNMENT", term: 2, latestPoll: null, races: [], endsAtGameTimeMs: 200 });
    expect(s.lastResult).toMatchObject({ term: 1 });
  });
});
