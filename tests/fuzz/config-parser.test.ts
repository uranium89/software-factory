import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ConfigValidationError,
  parsePolicyYaml,
  parseStoryYaml,
  parseTeamYaml,
} from "../../src/domain/config-parser.ts";

// Deterministic PRNG for reproducible fuzz runs
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

const SEED_CORPUS = [
  "",
  "::::",
  "version: 999\nprojectName: ../bad",
  "version: 1\nprojectName: [unclosed",
  "null",
  "[]",
  "id: ../../etc/passwd\ntitle: bad",
  "version: 1\nautonomyMode: invalid_mode\nroles: {}",
  "\x00\x01\x02\xff\xfe",
  "a: &a [*a]",
];

describe("Fuzz: Config YAML Parsers (Test Type 8)", () => {
  it("never throws untyped exceptions on seed corpus or 250 mutated payloads", () => {
    const rng = makeRng(20261210);
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789:-_./[]{} \n\t\"'!@#$%^&*()";

    const inputs = [...SEED_CORPUS];
    for (let i = 0; i < 250; i++) {
      const len = Math.floor(rng() * 160);
      let s = "";
      for (let j = 0; j < len; j++) {
        s += chars[Math.floor(rng() * chars.length)] ?? " ";
      }
      inputs.push(s);
    }

    for (const payload of inputs) {
      for (const parser of [parseTeamYaml, parsePolicyYaml, parseStoryYaml]) {
        try {
          parser(payload);
        } catch (err) {
          assert.ok(
            err instanceof ConfigValidationError,
            `Expected ConfigValidationError, got ${String(err)}`,
          );
        }
      }
    }
  });
});
