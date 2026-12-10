import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");

function walk(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walk(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

const errors: string[] = [];

for (const file of walk(path.join(ROOT, "src"))) {
  const rel = path.relative(ROOT, file);
  const content = fs.readFileSync(file, "utf8");
  const lines = content.split("\n");

  lines.forEach((line, idx) => {
    if (/\bconsole\.log\(/.test(line)) {
      errors.push(`${rel}:${idx + 1}: forbidden console.log in src/ (use structured events or process.stdout)`);
    }
    if (/\bany\b/.test(line) && !line.trim().startsWith("//") && !line.trim().startsWith("*")) {
      // Allow `: unknown` instead of explicit `any`
      if (/:\s*any\b|\bas\s+any\b/.test(line)) {
        errors.push(`${rel}:${idx + 1}: forbidden explicit 'any' type`);
      }
    }
  });
}

if (errors.length > 0) {
  process.stderr.write(`Lint failed with ${errors.length} issue(s):\n${errors.join("\n")}\n`);
  process.exit(1);
}

process.stdout.write("Lint passed: 0 issues\n");
