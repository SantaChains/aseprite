import { afterEach, describe, expect, it } from "vitest";
import { LiveBackend } from "../../src/backend/live.js";
import { FakeExtension } from "../helpers/fake-extension.js";
import { waitFor } from "../helpers/wait.js";

// Regression: previously LiveBackend.exec refused to run when _info returned no
// spriteId, which made create_sprite / luaOpen deadlock on a fresh Aseprite
// workspace with zero open tabs ("No sprite is open in Aseprite").
describe("live backend on a fresh workspace with zero open tabs", () => {
  const cleanup: Array<() => void | Promise<void>> = [];
  afterEach(async () => {
    while (cleanup.length) await cleanup.pop()!();
  });

  it("runs bootstrap scripts with expect omitted, then adopts the created sprite", async () => {
    const token = "empty-workspace-token-0123456789";
    const live = new LiveBackend({ port: 0, token, asepritePath: "nonexistent", timeoutMs: 3000 });
    await live.ensureListening();
    const ext = new FakeExtension(live.boundPort, token, ""); // empty spriteId
    cleanup.push(() => live.close(), () => ext.close());
    await ext.connect();
await waitFor(() => live.isConnected, { label: "live connect" });

    const r1 = await live.exec('local s = Sprite(8, 8, ColorMode.RGB)\napp.activeSprite = s\nok_result({ created = true })', { mutating: true });
    expect(r1.ok).toBe(true);
    const evalMsg1 = ext.sent.find((m) => m.cmd === "_eval");
    expect(evalMsg1?.args?.expect).toBeUndefined();

    // After create_sprite ran, a tab is now open -> next call adopts it and guards it.
    ext.on("_info", () => ({ spriteId: "s-new", name: "created", version: "1.3.18", extension: "fake" }));
    const r2 = await live.exec('local s = app.activeSprite\nok_result({ id = s and 1 or 0 })', { mutating: false });
    expect(r2.ok).toBe(true);
    const evalMsgs = ext.sent.filter((m) => m.cmd === "_eval");
    expect(evalMsgs[1]?.args?.expect).toBe("s-new");
  });
});
