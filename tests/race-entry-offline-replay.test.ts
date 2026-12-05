import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  replayRaceEntryFixtures,
  type RaceEntryOfflineReplayInput,
} from "@/domain/race-entry-offline-replay";
import fixture from "./fixtures/race-entry-offline-replay.json";

function replay(race: Partial<RaceEntryOfflineReplayInput["races"][number]>) {
  const input = fixture as RaceEntryOfflineReplayInput;
  return replayRaceEntryFixtures({
    ...input,
    races: [{ ...input.races[0]!, ...race }],
  }).results[0];
}

describe("standalone race-entry synthetic replay", () => {
  it("matches the CLI and excludes a faster unselected Core", () => {
    const expected = replayRaceEntryFixtures(
      fixture as RaceEntryOfflineReplayInput,
    );
    const stdout = execFileSync(process.execPath, [
      "scripts/dna-race-entry-replay.mjs",
      "tests/fixtures/race-entry-offline-replay.json",
    ]);
    expect(JSON.parse(stdout.toString())).toEqual(expected);
    expect(expected).toMatchObject({
      gameEntryAllowed: false,
      queueAllowed: false,
      results: [
        { outcome: "provisional_pick", coreId: "101", medianMarginMs: 2000 },
        { outcome: "skip", reason: "below_half_full" },
        { outcome: "skip", reason: "unavailable" },
      ],
    });
  });

  it("enforces rounded-up half-full before scoring in the Helix lane too", () => {
    expect(
      replay({
        lane: "helix",
        filledGateCount: 2,
        entrantCoreIds: ["901", "902"],
      }),
    ).toMatchObject({ reason: "below_half_full" });
    expect(replay({ lane: "helix" })).toMatchObject({
      outcome: "provisional_pick",
    });
  });

  it("accepts exactly half for an even field and skips full or closed races", () => {
    expect(replay({ gateCount: 6 })).toMatchObject({
      outcome: "provisional_pick",
    });
    expect(replay({ gateCount: 3 })).toMatchObject({ reason: "full" });
    expect(replay({ status: "closed" })).toMatchObject({ reason: "not_open" });
  });

  it("drops a provisional pick when the same five-gate race fills", () => {
    const input = fixture as RaceEntryOfflineReplayInput;
    const race = input.races[0]!;
    const first = replayRaceEntryFixtures({ ...input, races: [race] });
    const next = replayRaceEntryFixtures({
      ...input,
      evaluatedAt: "2026-12-01T00:01:20Z",
      races: [
        {
          ...race,
          observedAt: "2026-12-01T00:01:10Z",
          filledGateCount: 5,
          entrantCoreIds: [...race.entrantCoreIds, "904", "905"],
        },
      ],
    });

    expect(first.results[0]).toMatchObject({
      raceId: race.raceId,
      filledGates: 3,
      totalGates: 5,
      outcome: "provisional_pick",
      coreId: "101",
    });
    expect(next.results[0]).toMatchObject({
      raceId: race.raceId,
      filledGates: 5,
      totalGates: 5,
      outcome: "skip",
      reason: "full",
    });
    expect(next.results[0]).not.toHaveProperty("coreId");
    for (const result of [first, next]) {
      expect(result.queueAllowed).toBe(false);
      expect(result.gameEntryAllowed).toBe(false);
    }
  });

  it("skips stale fields, changed opponent identities and any already-entered owned Core", () => {
    expect(replay({ observedAt: "2026-12-01T00:00:00.000Z" })).toMatchObject({
      outcome: "provisional_pick",
    });
    expect(replay({ observedAt: "2026-11-30T23:59:59.999Z" })).toMatchObject({
      reason: "stale_or_invalid_field",
    });
    expect(replay({ entrantCoreIds: ["901", "902", "904"] })).toMatchObject({
      reason: "inconsistent_or_invalid_evidence",
    });
    expect(replay({ entrantCoreIds: ["901", "902", "102"] })).toMatchObject({
      reason: "owned_core_already_entered",
    });
  });

  it("never treats an unknown rival or faster known field as a pick", () => {
    const race = (fixture as RaceEntryOfflineReplayInput).races[0]!;
    const evidence = race.evidence;
    const first = evidence.opponents[0]!;
    expect(
      replay({
        evidence: {
          ...evidence,
          opponents: [
            { ...first, profile: null },
            ...evidence.opponents.slice(1),
          ],
        },
      }),
    ).toMatchObject({ reason: "unavailable" });
    expect(
      replay({
        evidence: {
          ...evidence,
          opponents: [
            {
              ...first,
              profile: {
                ...first.profile!,
                optimisticTimeMs: 57000,
                medianTimeMs: 57800,
                conservativeTimeMs: 58500,
              },
            },
            ...evidence.opponents.slice(1),
          ],
        },
      }),
    ).toMatchObject({ reason: "no_positive_median_margin" });
  });

  it("refuses live provenance and selections outside the supplied vault", () => {
    const input = fixture as RaceEntryOfflineReplayInput;
    expect(() =>
      replayRaceEntryFixtures({ ...input, ownedCoreIds: ["102"] }),
    ).toThrow("owned Cores");
    expect(() =>
      replayRaceEntryFixtures({
        ...input,
        source: "live" as RaceEntryOfflineReplayInput["source"],
      }),
    ).toThrow("Invalid synthetic replay");
  });
});
