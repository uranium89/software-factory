import {
  PolicyConfigSchema,
  StorySchema,
  TeamConfigSchema,
  type PolicyConfig,
  type Story,
  type TeamConfig,
} from "./schemas.ts";
import YAML from "yaml";
import type { ZodType, ZodTypeDef } from "zod";

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigValidationError";
  }
}

function parseYamlWithSchema<T>(
  raw: string,
  schema: ZodType<T, ZodTypeDef, unknown>,
  label: string,
): T {
  let doc: unknown;
  try {
    doc = YAML.parse(raw, { maxAliasCount: 25, logLevel: "silent" });
  } catch (err) {
    throw new ConfigValidationError(
      `Invalid YAML in ${label}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const parsed = schema.safeParse(doc);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
      .join("; ");
    throw new ConfigValidationError(`Schema validation failed for ${label}: ${details}`);
  }
  return parsed.data;
}

export function parseTeamYaml(raw: string): TeamConfig {
  return parseYamlWithSchema(raw, TeamConfigSchema, ".factory/team.yaml");
}

export function parsePolicyYaml(raw: string): PolicyConfig {
  return parseYamlWithSchema(raw, PolicyConfigSchema, ".factory/policy.yaml");
}

export function parseStoryYaml(raw: string): Story {
  return parseYamlWithSchema(raw, StorySchema, "story YAML");
}

export function serializeYaml(value: unknown): string {
  return YAML.stringify(value);
}
