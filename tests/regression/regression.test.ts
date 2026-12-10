import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SafeIdSchema } from "../../src/domain/schemas.ts";
import { redactSecrets } from "../../src/domain/security.ts";

describe("Regression Suite (Test Type 6)", () => {
  it("REG-001: SafeIdSchema rejects Windows/POSIX path separators and null bytes", () => {
    for (const bad of ["foo\\bar", "foo/bar", "foo\0bar", "..", "."]) {
      assert.equal(SafeIdSchema.safeParse(bad).success, false);
    }
  });

  it("REG-002: redactSecrets masks common API keys without corrupting surrounding JSON", () => {
    const raw = JSON.stringify({
      msg: "failed auth",
      gh: "ghp_1234567890abcdefghijklmnopqrstuvwxyz",
      ant: "sk-ant-api03-abcdef1234567890",
      oai: "sk-proj-abcdef1234567890",
    });
    const clean = redactSecrets(raw);
    assert.equal(clean.includes("ghp_12345"), false);
    assert.equal(clean.includes("sk-ant-"), false);
    assert.equal(clean.includes("sk-proj-"), false);
    assert.doesNotThrow(() => JSON.parse(clean));
  });
});
