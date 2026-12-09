#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { createCompanionServer } from "./server.mjs";

const portArgIdx = process.argv.indexOf("--port");
const configArgIdx = process.argv.indexOf("--config");
const port = portArgIdx >= 0 ? Number(process.argv[portArgIdx + 1]) || 4319 : 4319;
const configPath =
  configArgIdx >= 0
    ? process.argv[configArgIdx + 1]
    : path.join(os.homedir(), ".cue2code", "companion.json");

const companion = await createCompanionServer({ port, configPath });
console.log(`Cue2Code Companion listening on ${companion.url}`);
console.log(`Pairing token: ${companion.token}`);

const shutdown = async () => {
  await companion.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
