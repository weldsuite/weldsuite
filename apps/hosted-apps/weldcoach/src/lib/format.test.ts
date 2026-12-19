import { describe, expect, it } from "vitest";
import { initials } from "./format";

describe("initials", () => {
  it("takes the first and last word", () => {
    expect(initials("sam de rivera")).toBe("SR");
  });

  it("skips words that do not start with a letter", () => {
    expect(initials("Sam Rivera (sample)")).toBe("SR");
    expect(initials("Ana & Bo")).toBe("AB");
  });

  it("falls back to a question mark", () => {
    expect(initials("  ")).toBe("?");
  });
});
