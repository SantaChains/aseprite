import { describe, expect, it } from "vitest";
import { luaEscape, luaPath, luaColor, parseColor, rejectTraversal, checkImagePath } from "../../src/core/security.js";
import { parseResult, RESULT_MARKER } from "../../src/core/result.js";

describe("security", () => {
  it("luaEscape escapes backslash, quote, newlines and NUL as three digits (B50)", () => {
    expect(luaEscape('a"b\\c\nd\re\0f')).toBe('a\\"b\\\\c\\nd\\re\\000f');
    // Greedy \ddd must not swallow following digits: \0 + '12' used to decode to byte 12.
    expect(luaEscape("\0" + "12")).toBe("\\00012");
    expect(luaEscape("\0" + "7")).toBe("\\0007");
    expect(luaEscape("\0\0")).toBe("\\000\\000");
  });

  it("luaPath normalizes backslashes", () => {
    expect(luaPath("C:\\x\\y.aseprite")).toBe("C:/x/y.aseprite");
  });

  it("luaColor builds a Color literal", () => {
    expect(luaColor("#ff0000")).toBe("Color{ r=255, g=0, b=0, a=255 }");
    expect(luaColor("#ff000080")).toBe("Color{ r=255, g=0, b=0, a=128 }");
  });

  it("parseColor validates", () => {
    expect(parseColor("#0f0")).toEqual({ r: 0, g: 255, b: 0, a: 255 });
    expect(() => parseColor("xyz")).toThrow();
  });

  it("rejectTraversal blocks escaping .. but not in-place a/../b or foo..bar", () => {
    expect(() => rejectTraversal("../b")).toThrow();
    expect(() => rejectTraversal("a/../b")).not.toThrow();
    expect(() => rejectTraversal("foo..bar.aseprite")).not.toThrow();
  });

  it("checkImagePath requires absolute + image extension", () => {
    expect(() => checkImagePath("relative.png")).toThrow();
    expect(() => checkImagePath("C:/x/y.txt")).toThrow();
    expect(() => checkImagePath("C:/x/y.aseprite")).not.toThrow();
  });
});

describe("result protocol", () => {
  it("parses a success marker", () => {
    const r = parseResult(`noise\n${RESULT_MARKER}{"ok":true,"drawn":3}\n`);
    expect(r.ok).toBe(true);
    expect(r.data?.drawn).toBe(3);
  });

  it("parses a failure marker", () => {
    const r = parseResult(`${RESULT_MARKER}{"ok":false,"error":"boom"}`);
    expect(r.ok).toBe(false);
    expect(r.error).toBe("boom");
  });

  it("falls back to stdout when no marker", () => {
    const r = parseResult("plain output");
    expect(r.ok).toBe(true);
    expect(r.data?.stdout).toBe("plain output");
  });
});