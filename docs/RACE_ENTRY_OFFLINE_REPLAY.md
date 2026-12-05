# Race Entry Bot: offline replay milestone

Run with Node 22.15+ (Node 24 recommended), using the bundled synthetic data:

```sh
node scripts/dna-race-entry-replay.mjs tests/fixtures/race-entry-offline-replay.json
```

The CLI reads a local JSON fixture and prints decisions. It has no API client,
account login, wallet integration, queue, submission, or spend capability.
Both Free and Helix labels are simulation cases only. The fixture is not evidence
of current rules, balance, fee schedules, wallet behavior, or live endpoint support.

Selections are explicit per Free/Helix lane, racing mode, exact distance and format.
Only owner-selected and eligible Cores reach the existing pre-entry ranking.
A race must be open, observed within the configured time window, at least half
filled (round up), and not full. Incomplete fields, changed opponent identities,
unknown opponent history and an already-entered owned Core block a provisional
pick. A pick must have a positive median-time margin to its strongest verified
opponent. A provisional pick is not a calibrated win probability.

## Evidence for independent review

Use a clean checkout at the exact pull request head. Run the command above,
then run `npm test -- tests/race-entry-offline-replay.test.ts`.
Record the commit SHA, commands, pass/fail results and any limitations on the PR.
Verify that the fixture below half full is skipped, an eligible race at the
threshold can return a provisional pick, and both permission fields are false.
The test suite also checks full, closed, stale and incomplete fields.

A changed commit needs a new review. CI and this replay are evidence only:
they do not approve live access, game entry, deployment or release.
The simulation reuses the existing Open Race evaluator; it does not alter
the accepted ranking methodology or estimate win probability.

## Test-vault commissioning boundary

1. Confirm the email-only account can read its own vault and open fields,
   without wallet credentials or write permissions. Never use another vault's
   holdings as a substitute for the test vault.
2. Use only nominated test Cores and explicitly free races for the first
   read-only live shadow run. Record freshness, entrant identities, the rule
   and exact fee evidence, provisional candidates and skips. Treat unknown
   price or ownership as a stop, not a free race.
3. Compare the shadow output after a new entrant, filled last gate, closed race,
   missing opponent evidence, and stale observation. Record whether the
   platform rules support the intended test, and keep the website unchanged.
4. Keep live submissions, wallet signing, transfers and any Helix spend out
   of this change. Verify the actual Helix contract and cost model separately;
   absence of a MetaMask popup does not prove an entry is free or authorized.
