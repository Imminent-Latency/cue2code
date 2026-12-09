import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const resultsDir = fileURLToPath(new URL("../results", import.meta.url));
const files = (await readdir(resultsDir)).filter((f) => f.endsWith(".json")).sort();

for (const f of files) {
  const data = JSON.parse(await readFile(path.join(resultsDir, f), "utf8"));
  if (f === "brotli-sizes.json") {
    console.log("=== BROTLI SIZES ===");
    for (const g of data.groups) {
      console.log(`  ${g.id}: raw=${g.rawMB}MB, gzip=${g.gzipMB}MB, brotliQ6=${g.brotliQ6MB}MB (${g.fileCount} files)`);
    }
    continue;
  }
  if (f === "pass2-summary.json" || f === "spike0-summary.json") {
    console.log(`=== ${f} ===`);
    console.log(JSON.stringify(data, null, 2));
    continue;
  }
  const transferMB =
    data.network?.totalTransferMB ??
    (data.network?.totalTransferBytes ? Number((data.network.totalTransferBytes / 1048576).toFixed(2)) : 0);
  const decodedMB =
    data.network?.totalDecodedMB ??
    (data.network?.totalDecodedBytes ? Number((data.network.totalDecodedBytes / 1048576).toFixed(2)) : 0);
  console.log(
    `${f} | passed=${data.passed} | ver=${data.browserVersion || "-"} | transferMB=${transferMB} | decodedMB=${decodedMB} | timing=${JSON.stringify(data.timing || {})} | heartbeat=${JSON.stringify(data.heartbeat || {})} | memory=${JSON.stringify(data.memory || {})} | fixtures=${(data.fixtures || []).map((x) => `${x.name}:${x.passed}(${x.elapsedMs}ms)`).join(", ")} | error=${data.error?.split("\n")[0] || "none"}`,
  );
}
