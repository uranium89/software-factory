import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const SRC_ROOT = path.resolve(import.meta.dirname, "../../src");

function listTsFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(full);
    }
  }
  return files;
}

function extractImports(content: string): string[] {
  const specs: string[] = [];
  const regex = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+["']([^"']+)["']/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    if (match[1]) specs.push(match[1]);
  }
  return specs;
}

describe("Architecture: Hexagonal Dependency Direction", () => {
  it("domain/ never imports node built-ins or outer layers", () => {
    const files = listTsFiles(path.join(SRC_ROOT, "domain"));
    assert.ok(files.length > 0, "domain directory must contain TypeScript modules");
    for (const file of files) {
      const imports = extractImports(fs.readFileSync(file, "utf8"));
      for (const spec of imports) {
        assert.equal(
          spec.startsWith("node:"),
          false,
          `${path.relative(SRC_ROOT, file)} must not import Node builtin ${spec}`,
        );
        assert.equal(
          /\/(ports|application|adapters|daemon|cli)\//.test(spec),
          false,
          `${path.relative(SRC_ROOT, file)} must not import outer layer ${spec}`,
        );
      }
    }
  });

  it("ports/ imports only domain/ and never outer layers or node:fs/child_process", () => {
    const files = listTsFiles(path.join(SRC_ROOT, "ports"));
    for (const file of files) {
      const imports = extractImports(fs.readFileSync(file, "utf8"));
      for (const spec of imports) {
        assert.equal(
          /\/(application|adapters|daemon|cli)\//.test(spec),
          false,
          `${path.relative(SRC_ROOT, file)} must not import outer layer ${spec}`,
        );
        assert.equal(
          spec === "node:fs" || spec === "node:child_process",
          false,
          `${path.relative(SRC_ROOT, file)} must not import I/O builtin ${spec}`,
        );
      }
    }
  });

  it("application/ never imports adapters/, daemon/, or cli/", () => {
    const files = listTsFiles(path.join(SRC_ROOT, "application"));
    for (const file of files) {
      const imports = extractImports(fs.readFileSync(file, "utf8"));
      for (const spec of imports) {
        assert.equal(
          /\/(adapters|daemon|cli)\//.test(spec),
          false,
          `${path.relative(SRC_ROOT, file)} must not import outer layer ${spec}`,
        );
      }
    }
  });
});
