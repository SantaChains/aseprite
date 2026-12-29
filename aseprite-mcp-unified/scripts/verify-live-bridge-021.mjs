// One-shot live verification: claim running GUI bridge -> sync & hot-reload bridge 0.2.1
// -> verify version and doctor bridgeFilesInSync -> release (bridge fails over back).
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const PKG = "D:/LocalSend/Files/pro/aseprite/aseprite-mcp-unified";
const ASE = "D:/LocalSend/Files/pro/aseprite/build-ui/bin/aseprite.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [`${PKG}/dist/index.js`],
  env: { ...process.env, ASEPRITE_PATH: ASE },
  stderr: "inherit",
});
const client = new Client({ name: "verify-bridge-021", version: "1" });
const textOf = (r) => (r.content ?? []).map((c) => c.text ?? "").join("\n");
const dataOf = (r) => JSON.parse(textOf(r));

try {
  await client.connect(transport);
  await client.callTool({ name: "live_status", arguments: { claim: true } });
  let st = null;
  for (let i = 0; i < 60; i++) {
    st = dataOf(await client.callTool({ name: "live_status", arguments: {} }));
    if (st.liveConnected) break;
    await sleep(300);
  }
  if (!st?.liveConnected) throw new Error("bridge did not attach to verification server within 18s");
  console.log("attached bridge version before reload:", st.extensionVersion);

  const rel = await client.callTool({ name: "reload_bridge", arguments: { syncFromRepo: true } });
  console.log("reload_bridge result isError:", Boolean(rel.isError), textOf(rel).slice(0, 500));

  for (let i = 0; i < 60; i++) {
    await sleep(500);
    try {
      st = dataOf(await client.callTool({ name: "live_status", arguments: {} }));
      if (st.liveConnected && st.extensionVersion === "0.2.1") break;
    } catch { /* bridge briefly disconnected during reload */ }
  }
  console.log("after reload liveConnected:", st?.liveConnected, "extensionVersion:", st?.extensionVersion);
  if (st?.extensionVersion !== "0.2.1") throw new Error("expected bridge 0.2.1 after reload");
} finally {
  await client.close().catch(() => {});
}

await sleep(1500);
const doctorRaw = execFileSync(process.execPath, [`${PKG}/dist/index.js`, "doctor", "--json"], {
  env: { ...process.env, ASEPRITE_PATH: ASE }, encoding: "utf8",
});
const doc = JSON.parse(doctorRaw);
console.log(JSON.stringify({
  doctorBridgeFilesInSync: doc.bridgeFilesInSync,
  mismatchedFiles: doc.mismatchedFiles,
  prefPort: doc.prefPort,
  prefTokenMatches: doc.prefTokenMatches,
  iniScriptAccessGranted: doc.iniScriptAccessGranted,
  endpointsFromRegistry: doc.endpointsFromRegistry,
  tcpPort9123Open: doc.tcpPort9123Open,
}, null, 2));
// A "verify" script that only prints doctor output would exit 0 on a broken
// install; assert the invariants instead (L9).
const failures = [];
if (!doc.bridgeFilesInSync) failures.push(`bridgeFilesInSync=false (${(doc.mismatchedFiles ?? []).join(", ") || "no detail"})`);
if (doc.prefTokenMatches === false) failures.push("prefTokenMatches=false");
if (doc.iniScriptAccessGranted === false) failures.push("iniScriptAccessGranted=false");
if (failures.length) {
  console.error("[verify-live-bridge] FAIL: " + failures.join("; "));
  process.exit(1);
}
console.log("[verify-live-bridge] PASS (doctor invariants hold)");
