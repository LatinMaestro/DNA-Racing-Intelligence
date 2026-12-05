import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/domain/")) {
      const path = specifier.slice(2);
      return nextResolve(
        new URL(`../${path}.ts`, import.meta.url).href,
        context,
      );
    }
    return nextResolve(specifier, context);
  },
});

try {
  const [fixturePath, ...rest] = process.argv.slice(2);
  if (!fixturePath || rest.length) {
    throw new Error(
      "Usage: node scripts/dna-race-entry-replay.mjs fixture.json",
    );
  }
  const { replayRaceEntryFixtures } =
    await import("../domain/race-entry-offline-replay.ts");
  const fixture = JSON.parse(await readFile(fixturePath, "utf8"));
  console.log(JSON.stringify(replayRaceEntryFixtures(fixture), null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Replay failed.");
  process.exitCode = 1;
}
