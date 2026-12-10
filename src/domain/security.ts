const SECRET_PATTERNS: ReadonlyArray<{ name: string; regex: RegExp }> = [
  { name: "GitHub Token", regex: /\b(gh[pousr]_[A-Za-z0-9_]{16,})\b/g },
  { name: "Anthropic Key", regex: /\b(sk-ant-[A-Za-z0-9\-_]{12,})\b/g },
  { name: "OpenAI Key", regex: /\b(sk-(?:proj-)?[A-Za-z0-9\-_]{16,})\b/g },
  { name: "AWS Access Key", regex: /\b(AKIA[0-9A-Z]{16})\b/g },
  { name: "Private Key Block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
];

export interface SecretFinding {
  kind: string;
  matchPreview: string;
}

/**
 * Redacts known secret token formats from text before logging or committing telemetry (T-4).
 */
export function redactSecrets(input: string): string {
  let output = input;
  for (const { regex } of SECRET_PATTERNS) {
    const fresh = new RegExp(regex.source, regex.flags);
    output = output.replace(fresh, "[REDACTED]");
  }
  return output;
}

/**
 * Scans code or diff content for potential leaked credentials (T-4).
 */
export function scanContentForSecrets(content: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const { name, regex } of SECRET_PATTERNS) {
    const fresh = new RegExp(regex.source, regex.flags);
    let m: RegExpExecArray | null;
    while ((m = fresh.exec(content)) !== null) {
      const token = m[0] ?? "";
      findings.push({
        kind: name,
        matchPreview: token.length > 8 ? `${token.slice(0, 6)}...` : "***",
      });
    }
  }
  return findings;
}
