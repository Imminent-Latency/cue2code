import { existsSync, readFileSync, rmSync } from "node:fs";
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

function recoverTarget(
  journal: string,
  practicePath: string,
  sandboxPath: string,
  profileId: string,
) {
  if (!existsSync(journal)) return;
  const before = parseSnapshot(JSON.parse(readFileSync(journal, "utf8")));
  const practice = new AttemptStore(practicePath),
    sandbox = new AttemptStore(sandboxPath, true);
  try {
    practice.transaction(() => replaceLibrary(practice, before.practice));
    sandbox.transaction(() => replaceLibrary(sandbox, before.sandbox));
    writeExtras(before, profileId);
    advanceGeneration(profileId);
    rmSync(journal);
    console.log(
      "Recovered the previous library after an interrupted data operation.",
    );
  } finally {
    practice.db.close();
    sandbox.db.close();
  }
}

if (process.env.DUO_DATABASE) {
  recoverTarget(
    operationJournal(),
    practiceFile(),
    sandboxFile(),
    activeProfileId(),
  );
} else {
  for (const profile of readProfileRegistry().profiles) {
    recoverTarget(
      operationJournal(profile.id),
      practiceFileFor(profile.id),
      sandboxFileFor(profile.id),
      profile.id,
    );
  }
}
