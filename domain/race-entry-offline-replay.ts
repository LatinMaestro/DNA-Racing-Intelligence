import { evaluateOpenRaceOpportunity } from "@/domain/open-race-opportunity-evaluation";

type Evidence = Omit<
  Parameters<typeof evaluateOpenRaceOpportunity>[0],
  "opportunity" | "rankingId" | "evaluatedAt"
>;

type Lane = "free" | "helix";
type Selector = Readonly<{
  lane: Lane;
  mode: "bike" | "car" | "horse";
  distanceMetres: number;
  format: string;
  coreIds: readonly string[];
}>;

type ReplayRace = Omit<Selector, "coreIds"> &
  Readonly<{
    raceId: string;
    status: string;
    gateCount: number;
    filledGateCount: number;
    entrantCoreIds: readonly string[];
    observedAt: string;
    evidence: Evidence;
  }>;

export type RaceEntryOfflineReplayInput = Readonly<{
  source: "synthetic_fixture";
  evaluatedAt: string;
  maxFieldAgeSeconds: number;
  ownedCoreIds: readonly string[];
  selections: readonly Selector[];
  races: readonly ReplayRace[];
}>;

const modeIsKnown = (value: string) =>
  value === "bike" || value === "car" || value === "horse";

function ids(values: readonly string[]) {
  if (
    !Array.isArray(values) ||
    values.some((id) => typeof id !== "string" || !/^[1-9]\d*$/u.test(id)) ||
    new Set(values).size !== values.length
  ) {
    throw new Error("Malformed or repeated Core IDs.");
  }
  return new Set(values);
}

function scopeIsKnown(selection: Omit<Selector, "coreIds">) {
  return (
    (selection.lane === "free" || selection.lane === "helix") &&
    modeIsKnown(selection.mode) &&
    Number.isSafeInteger(selection.distanceMetres) &&
    selection.distanceMetres > 0 &&
    typeof selection.format === "string" &&
    selection.format.trim() !== ""
  );
}

export function replayRaceEntryFixtures(input: RaceEntryOfflineReplayInput) {
  const now = Date.parse(input.evaluatedAt);
  if (
    input.source !== "synthetic_fixture" ||
    !Number.isFinite(now) ||
    !Number.isSafeInteger(input.maxFieldAgeSeconds) ||
    input.maxFieldAgeSeconds < 1 ||
    input.maxFieldAgeSeconds > 3600 ||
    !Array.isArray(input.races) ||
    !Array.isArray(input.selections)
  ) {
    throw new Error("Invalid synthetic replay configuration.");
  }
  const owned = ids(input.ownedCoreIds);
  for (const selection of input.selections) {
    if (
      !scopeIsKnown(selection) ||
      ids(selection.coreIds).size === 0 ||
      selection.coreIds.some((coreId: string) => !owned.has(coreId))
    ) {
      throw new Error("Selections must specify a valid race and owned Cores.");
    }
  }
  const raceIds = new Set<string>();
  const results = (input.races as readonly ReplayRace[]).map((race) => {
    if (
      typeof race.raceId !== "string" ||
      race.raceId.trim() === "" ||
      raceIds.has(race.raceId)
    ) {
      throw new Error("Blank or repeated race identifier.");
    }
    raceIds.add(race.raceId);
    const base = {
      raceId: race.raceId,
      lane: race.lane,
      filledGates: race.filledGateCount,
      totalGates: race.gateCount,
    };
    const skip = (reason: string, detail: readonly string[] = []) => ({
      ...base,
      outcome: "skip" as const,
      reason,
      detail,
    });
    if (race.status !== "open" && race.status !== "filling") {
      return skip("not_open");
    }
    const observed = Date.parse(race.observedAt);
    if (
      !Number.isFinite(observed) ||
      observed > now ||
      now - observed > input.maxFieldAgeSeconds * 1000
    ) {
      return skip("stale_or_invalid_field");
    }
    if (
      !scopeIsKnown(race) ||
      !Number.isSafeInteger(race.gateCount) ||
      race.gateCount < 2 ||
      !Number.isSafeInteger(race.filledGateCount) ||
      race.filledGateCount < 0 ||
      race.filledGateCount > race.gateCount ||
      !Array.isArray(race.entrantCoreIds) ||
      race.entrantCoreIds.length !== race.filledGateCount
    ) {
      return skip("incomplete_or_invalid_field");
    }
    if (race.filledGateCount === race.gateCount) return skip("full");
    if (race.filledGateCount < Math.ceil(race.gateCount / 2)) {
      return skip("below_half_full");
    }

    try {
      const entrants = ids(race.entrantCoreIds);
      if ([...entrants].some((coreId) => owned.has(coreId))) {
        return skip("owned_core_already_entered");
      }
      const selected = new Set(
        (input.selections as readonly Selector[])
          .filter(
            (selection) =>
              selection.lane === race.lane &&
              selection.mode === race.mode &&
              selection.distanceMetres === race.distanceMetres &&
              selection.format === race.format,
          )
          .flatMap((selection) => selection.coreIds),
      );
      if (selected.size === 0) return skip("outside_selected_scope");
      const candidates = race.evidence.eligibleCandidates.filter(({ coreId }) =>
        selected.has(coreId),
      );
      if (candidates.length === 0) return skip("no_selected_eligible_core");
      const evaluation = evaluateOpenRaceOpportunity({
        ...race.evidence,
        eligibleCandidates: candidates,
        rankingId: `replay:${race.raceId}`,
        evaluatedAt: input.evaluatedAt,
        opportunity: {
          raceId: race.raceId,
          mode: race.mode,
          distanceMetres: race.distanceMetres,
          format: race.format,
          gateCount: race.gateCount,
          filledGateCount: race.filledGateCount,
          vacantGates: race.gateCount - race.filledGateCount,
          enteredOpponentCoreIds: [...entrants],
          observedAt: race.observedAt,
          eligibility: "needs_owner_core_restriction_check",
          rank: "not_evaluated",
          gameEntryAllowed: false,
        },
      });
      if (evaluation.decision !== "provisional_pick") {
        return skip(evaluation.decision, evaluation.explanation);
      }
      const leader = evaluation.ranking.rankedCandidates.find(
        ({ coreId }) => coreId === evaluation.recommendedCoreId,
      );
      const margin = leader?.marginToStrongestOpponentMs;
      if (leader === undefined || margin == null || margin <= 0) {
        return skip("no_positive_median_margin", evaluation.explanation);
      }
      return {
        ...base,
        outcome: "provisional_pick" as const,
        coreId: leader.coreId,
        strongestOpponentCoreId: evaluation.ranking.strongestOpponentCoreId,
        medianMarginMs: margin,
        observedAt: race.observedAt,
        detail: evaluation.explanation,
      };
    } catch {
      return skip("inconsistent_or_invalid_evidence");
    }
  });

  return {
    mode: "synthetic_dry_run" as const,
    evaluatedAt: input.evaluatedAt,
    queueAllowed: false as const,
    gameEntryAllowed: false as const,
    results,
  };
}
