import { existsSync, readFileSync, rmSync } from "node:fs";
import { c2cEnv } from "../lib/env.mjs";
import { AttemptStore } from "../lib/store";
import {
  activeProfileId,
  practiceFile,
  practiceFileFor,
  readProfileRegistry,
  sandboxFile,
  sandboxFileFor,
} from "../lib/practice-storage.mjs";
import {
  operationJournal,
  writeExtras,
  advanceGeneration,
} from "../lib/data-environment";
import { parseSnapshot, replaceLibrary } from "../lib/snapshots";

async function recoverTarget(
  journal: string,
  practicePath: string,
  sandboxPath: string,
  profileId: string,
) {
  if (!existsSync(journal)) return;
  const before = parseSnapshot(JSON.parse(readFileSync(journal, "utf8")));
  const practice = await AttemptStore.open(practicePath),
    sandbox = await AttemptStore.open(sandboxPath, true);
  try {
    await practice.transaction(() => replaceLibrary(practice, before.practice));
    await sandbox.transaction(() => replaceLibrary(sandbox, before.sandbox));
    writeExtras(before, profileId);
    advanceGeneration(profileId);
    rmSync(journal);
    console.log(
      "Recovered the previous library after an interrupted data operation.",
    );
  } finally {
    await practice.close();
    await sandbox.close();
  }
}

async function main() {
  if (c2cEnv("DATABASE")) {
    await recoverTarget(
      operationJournal(),
      practiceFile(),
      sandboxFile(),
      activeProfileId(),
    );
  } else {
    for (const profile of readProfileRegistry().profiles) {
      await recoverTarget(
        operationJournal(profile.id),
        practiceFileFor(profile.id),
        sandboxFileFor(profile.id),
        profile.id,
      );
    }
  }
}

await main();
