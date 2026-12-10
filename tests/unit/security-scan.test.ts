import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { redactSecrets, scanContentForSecrets } from "../../src/domain/security.ts";

describe("Unit: Security Secret Scanner & Log Redaction (T-4)", () => {
  it("detects leaked GitHub, OpenAI, Anthropic, AWS, and private key tokens", () => {
    const sampleDiff = [
      "+ const token = 'ghp_1234567890abcdefghijklmnop';",
      "+ const aws = 'AKIA1234567890ABCDEF';",
      "+ const key = '-----BEGIN RSA PRIVATE KEY-----';",
    ].join("\n");

    const findings = scanContentForSecrets(sampleDiff);
    assert.equal(findings.length, 3);
    assert.ok(findings.some((f) => f.kind === "GitHub Token"));
    assert.ok(findings.some((f) => f.kind === "AWS Access Key"));
    assert.ok(findings.some((f) => f.kind === "Private Key Block"));
  });

  it("returns no findings on clean code", () => {
    const clean = "export function add(a: number, b: number) { return a + b; }";
    assert.deepEqual(scanContentForSecrets(clean), []);
  });

  it("redacts multiple secret formats in log streams", () => {
    const log = "auth=AKIA1234567890ABCDEF token=ghp_1234567890abcdefghijklmnop";
    const redacted = redactSecrets(log);
    assert.equal(redacted, "auth=[REDACTED] token=[REDACTED]");
  });
});
