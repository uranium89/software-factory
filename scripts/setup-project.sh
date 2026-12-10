#!/usr/bin/env bash
set -euo pipefail

DEFAULT_FACTORY_REPO="https://github.com/uranium89/software-factory.git"
DEFAULT_FACTORY_BRANCH="main"
DEFAULT_FACTORY_HOME="${FACTORY_HOME:-$HOME/.software-factory}"
DEFAULT_BIN_DIR="${FACTORY_BIN_DIR:-$HOME/.local/bin}"

usage() {
  cat <<EOF
Usage:
  setup-project.sh <target-dir> [options]

  # Or run directly via curl:
  curl -fsSL https://raw.githubusercontent.com/uranium89/software-factory/main/scripts/setup-project.sh | bash -s -- <target-dir> [options]

Initialize an empty (or new) project directory with Git and Software Factory.

Options:
  --name <project-name>     Project name in .factory/team.yaml (default: directory basename)
  --goal "<text>"           Optional initial product goal to submit right after init
  --runner <kind>           Set default runner for po/scrum-master/architect/dev/qa/appsec
                            (scripted | claude-cli | codex-cli | gemini-cli | opencode-cli | opencode-go | llm-api)
  --model <model-id>        Optional model override for configured roles (e.g. opencode-go/glm-5)
  --agent-shims             Also write CLAUDE.md and GEMINI.md pointers alongside AGENTS.md
  --git-name "<name>"       Git user.name if not configured in target repo
  --git-email "<email>"     Git user.email if not configured in target repo
  --factory-home <dir>      Install location when run via curl (default: ~/.software-factory)
  --factory-repo <url>      Source repo URL when run via curl (default: $DEFAULT_FACTORY_REPO)
  --factory-branch <ref>    Branch/tag to clone when run via curl (default: $DEFAULT_FACTORY_BRANCH)
  --bin-dir <dir>           Directory for the 'factory' launcher shim (default: ~/.local/bin)
  -h, --help                Show this help message

Examples:
  curl -fsSL https://raw.githubusercontent.com/uranium89/software-factory/main/scripts/setup-project.sh | bash -s -- ./my-new-app
  curl -fsSL https://raw.githubusercontent.com/uranium89/software-factory/main/scripts/setup-project.sh | bash -s -- ./my-new-app --goal "Build a REST API"
  ./scripts/setup-project.sh ~/projects/my-new-app --runner claude-cli --agent-shims
EOF
}

if [[ $# -eq 0 ]]; then
  usage
  exit 1
fi

TARGET_DIR=""
PROJECT_NAME=""
GOAL=""
RUNNER="scripted"
MODEL=""
AGENT_SHIMS="false"
GIT_NAME=""
GIT_EMAIL=""
FACTORY_HOME_OPT="$DEFAULT_FACTORY_HOME"
FACTORY_REPO_OPT="${FACTORY_REPO:-$DEFAULT_FACTORY_REPO}"
FACTORY_BRANCH_OPT="${FACTORY_BRANCH:-$DEFAULT_FACTORY_BRANCH}"
BIN_DIR_OPT="$DEFAULT_BIN_DIR"

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --name)
      [[ $# -ge 2 ]] || { echo "Error: --name requires a value" >&2; exit 1; }
      PROJECT_NAME="$2"
      shift 2
      ;;
    --goal)
      [[ $# -ge 2 ]] || { echo "Error: --goal requires a value" >&2; exit 1; }
      GOAL="$2"
      shift 2
      ;;
    --runner)
      [[ $# -ge 2 ]] || { echo "Error: --runner requires a value" >&2; exit 1; }
      RUNNER="$2"
      shift 2
      ;;
    --model)
      [[ $# -ge 2 ]] || { echo "Error: --model requires a value" >&2; exit 1; }
      MODEL="$2"
      shift 2
      ;;
    --agent-shims)
      AGENT_SHIMS="true"
      shift
      ;;
    --git-name)
      [[ $# -ge 2 ]] || { echo "Error: --git-name requires a value" >&2; exit 1; }
      GIT_NAME="$2"
      shift 2
      ;;
    --git-email)
      [[ $# -ge 2 ]] || { echo "Error: --git-email requires a value" >&2; exit 1; }
      GIT_EMAIL="$2"
      shift 2
      ;;
    --factory-home)
      [[ $# -ge 2 ]] || { echo "Error: --factory-home requires a value" >&2; exit 1; }
      FACTORY_HOME_OPT="$2"
      shift 2
      ;;
    --factory-repo)
      [[ $# -ge 2 ]] || { echo "Error: --factory-repo requires a value" >&2; exit 1; }
      FACTORY_REPO_OPT="$2"
      shift 2
      ;;
    --factory-branch)
      [[ $# -ge 2 ]] || { echo "Error: --factory-branch requires a value" >&2; exit 1; }
      FACTORY_BRANCH_OPT="$2"
      shift 2
      ;;
    --bin-dir)
      [[ $# -ge 2 ]] || { echo "Error: --bin-dir requires a value" >&2; exit 1; }
      BIN_DIR_OPT="$2"
      shift 2
      ;;
    -*)
      echo "Error: Unknown option: $1" >&2
      usage
      exit 1
      ;;
    *)
      if [[ -z "$TARGET_DIR" ]]; then
        TARGET_DIR="$1"
        shift
      else
        echo "Error: Unexpected argument: $1" >&2
        usage
        exit 1
      fi
      ;;
  esac
done

if [[ -z "$TARGET_DIR" ]]; then
  echo "Error: <target-dir> is required" >&2
  usage
  exit 1
fi

case "$RUNNER" in
  scripted|claude-cli|codex-cli|gemini-cli|opencode-cli|opencode-go|llm-api) ;;
  *)
    echo "Error: Invalid --runner '$RUNNER' (expected scripted|claude-cli|codex-cli|gemini-cli|opencode-cli|opencode-go|llm-api)" >&2
    exit 1
    ;;
esac

if ! command -v node >/dev/null 2>&1; then
  echo "Error: node is required (>= 24.0.0)" >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is required" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [[ "$NODE_MAJOR" -lt 24 ]]; then
  echo "Error: Node.js >= 24.0.0 is required (found $(node -v))" >&2
  exit 1
fi

# Detect whether running from a local clone or piped via `curl ... | bash`
FACTORY_ROOT=""
SOURCE_PATH="${BASH_SOURCE[0]:-}"
if [[ -n "$SOURCE_PATH" && -f "$SOURCE_PATH" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "$SOURCE_PATH")" && pwd)"
  CANDIDATE_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
  if [[ -f "$CANDIDATE_ROOT/src/cli/main.ts" ]]; then
    FACTORY_ROOT="$CANDIDATE_ROOT"
  fi
fi

if [[ -z "$FACTORY_ROOT" ]]; then
  FACTORY_ROOT="$FACTORY_HOME_OPT"
  if [[ ! -f "$FACTORY_ROOT/src/cli/main.ts" ]]; then
    echo "Downloading software-factory into $FACTORY_ROOT..."
    mkdir -p "$(dirname "$FACTORY_ROOT")"
    git clone --depth 1 --branch "$FACTORY_BRANCH_OPT" "$FACTORY_REPO_OPT" "$FACTORY_ROOT"
  elif [[ -d "$FACTORY_ROOT/.git" ]]; then
    git -C "$FACTORY_ROOT" pull --ff-only >/dev/null 2>&1 || true
  fi
fi

CLI_ENTRY="$FACTORY_ROOT/src/cli/main.ts"

if [[ ! -d "$FACTORY_ROOT/node_modules" ]]; then
  echo "Installing software-factory dependencies in $FACTORY_ROOT..."
  npm --prefix "$FACTORY_ROOT" install --no-audit --no-fund
fi

# Install a `factory` launcher shim into BIN_DIR_OPT (best-effort)
SHIM_PATH="$BIN_DIR_OPT/factory"
if mkdir -p "$BIN_DIR_OPT" 2>/dev/null && [[ -w "$BIN_DIR_OPT" ]]; then
  cat > "$SHIM_PATH" <<SHIM
#!/usr/bin/env bash
exec node "$CLI_ENTRY" "\$@"
SHIM
  chmod +x "$SHIM_PATH"
fi

mkdir -p "$TARGET_DIR"
TARGET_DIR="$(cd "$TARGET_DIR" && pwd)"

if [[ -z "$PROJECT_NAME" ]]; then
  PROJECT_NAME="$(basename "$TARGET_DIR")"
fi

if [[ ! -d "$TARGET_DIR/.git" ]]; then
  git -C "$TARGET_DIR" init -b main
fi

if [[ -n "$GIT_NAME" ]]; then
  git -C "$TARGET_DIR" config user.name "$GIT_NAME"
elif ! git -C "$TARGET_DIR" config user.name >/dev/null 2>&1; then
  git -C "$TARGET_DIR" config user.name "Software Factory"
fi

if [[ -n "$GIT_EMAIL" ]]; then
  git -C "$TARGET_DIR" config user.email "$GIT_EMAIL"
elif ! git -C "$TARGET_DIR" config user.email >/dev/null 2>&1; then
  git -C "$TARGET_DIR" config user.email "factory@example.local"
fi

if ! git -C "$TARGET_DIR" rev-parse --verify HEAD >/dev/null 2>&1; then
  if [[ ! -f "$TARGET_DIR/README.md" ]]; then
    printf "# %s\n" "$PROJECT_NAME" > "$TARGET_DIR/README.md"
  fi
  if [[ ! -f "$TARGET_DIR/.gitignore" ]]; then
    printf "node_modules/\n.DS_Store\n*.log\n" > "$TARGET_DIR/.gitignore"
  fi
  git -C "$TARGET_DIR" add README.md .gitignore
  git -C "$TARGET_DIR" commit -m "chore: initial project commit"
fi

INIT_ARGS=(init --name "$PROJECT_NAME" --repo "$TARGET_DIR")
if [[ "$AGENT_SHIMS" == "true" ]]; then
  INIT_ARGS+=(--agent-shims)
fi
node "$CLI_ENTRY" "${INIT_ARGS[@]}"

if [[ "$RUNNER" != "scripted" || -n "$MODEL" ]]; then
  EFFECTIVE_MODEL="$MODEL"
  if [[ -z "$EFFECTIVE_MODEL" && "$RUNNER" == "opencode-go" ]]; then
    EFFECTIVE_MODEL="opencode-go/glm-5"
  fi
  node --input-type=module -e '
    import fs from "node:fs";
    import path from "node:path";
    import { createRequire } from "node:module";
    const require = createRequire(process.argv[1] + "/package.json");
    const YAML = require("yaml");
    const teamPath = path.join(process.argv[2], ".factory", "team.yaml");
    const team = YAML.parse(fs.readFileSync(teamPath, "utf8"));
    const runner = process.argv[3];
    const model = process.argv[4];
    for (const role of ["po", "scrum-master", "architect", "dev", "qa", "appsec"]) {
      if (team.roles[role]) {
        if (runner !== "scripted") team.roles[role].runner = runner;
        if (model) team.roles[role].model = model;
      }
    }
    fs.writeFileSync(teamPath, YAML.stringify(team), "utf8");
  ' "$FACTORY_ROOT" "$TARGET_DIR" "$RUNNER" "$EFFECTIVE_MODEL"
  git -C "$TARGET_DIR" add .factory/team.yaml
  git -C "$TARGET_DIR" commit -m "chore(factory): configure runner=${RUNNER}${EFFECTIVE_MODEL:+ model=$EFFECTIVE_MODEL}"
fi

if [[ -n "$GOAL" ]]; then
  node "$CLI_ENTRY" goal "$GOAL" --repo "$TARGET_DIR"
fi

PATH_NOTE=""
if [[ ":$PATH:" != *":$BIN_DIR_OPT:"* ]] && [[ -x "$SHIM_PATH" ]]; then
  PATH_NOTE=$'\nNote: Add '"$BIN_DIR_OPT"$' to your PATH to run `factory` directly:\n  export PATH="'"$BIN_DIR_OPT"':$PATH"'
fi

cat <<EOF

Setup complete for '$PROJECT_NAME' at:
  $TARGET_DIR

Generated agent onboarding files:
  - AGENTS.md
  - .agents/skills/software-factory/SKILL.md
  - .opencode/skills/software-factory/SKILL.md
  - .mcp.json (software-factory MCP server)
  - opencode.json (OpenCode local MCP server)
$PATH_NOTE

Next steps:
  1. Open your AI agent (OpenCode, Claude Code, Codex, Gemini CLI, Antigravity, Cursor) inside:
     $TARGET_DIR
     Your agent will automatically discover AGENTS.md, SKILL.md, .mcp.json, and opencode.json.

  2. Or run commands directly:
     node "$CLI_ENTRY" sprint run --id sprint-1 --version v0.1.0 --repo "$TARGET_DIR"
     node "$CLI_ENTRY" status --sprint sprint-1 --repo "$TARGET_DIR"
     node "$CLI_ENTRY" daemon --port 4317 --repo "$TARGET_DIR"
EOF
