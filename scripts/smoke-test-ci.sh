#!/usr/bin/env bash
#
# Smoke test: build wizard, pack it, install into a real Next.js app from
# wizard-workbench, and run in CI mode.
#
# Prerequisites:
#   - POSTHOG_PERSONAL_API_KEY env var (or in .env): a personal API key (phx_)
#   - WIZARD_CI_GATEWAY_TOKEN_FILE: path to a file holding the AI gateway key
#   - A wizard-workbench repo checked out (for the test app), pointed to by:
#       - WIZARD_WORKBENCH_ROOT=/path/to/wizard-workbench
#         or
#       - ../wizard-workbench relative to this repo
#
# Usage:
#   ./scripts/smoke-test-ci.sh                          # default: basic-integration/next-js/15-app-router-todo
#   ./scripts/smoke-test-ci.sh basic-integration/next-js/15-pages-router-saas
#
# Examples (personal API key already exported):
#   export WIZARD_CI_GATEWAY_TOKEN_FILE="$HOME/.config/posthog/wizard-gateway-token"
#   export POSTHOG_WIZARD_PROJECT_ID=12345
#   export POSTHOG_WIZARD_REGION=us
#   ./scripts/smoke-test-ci.sh
#   ./scripts/smoke-test-ci.sh basic-integration/next-js/15-pages-router-saas
#
# Both secrets and project settings may also be loaded from the workbench .env.
# See docs/local-dev.md for the separate API key and gateway token setup.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
WIZARD_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
WORKBENCH_ROOT="${WIZARD_WORKBENCH_ROOT:-}"

if [ -n "${WORKBENCH_ROOT}" ]; then
  # Normalise and validate user-provided path
  WORKBENCH_ROOT="$(cd "$WORKBENCH_ROOT" 2>/dev/null && pwd)" || {
    echo "ERROR: wizard-workbench not found at WIZARD_WORKBENCH_ROOT=$WIZARD_WORKBENCH_ROOT"
    exit 1
  }
else
  WORKBENCH_ROOT="$(cd "$WIZARD_ROOT/../wizard-workbench" 2>/dev/null && pwd)" || {
    echo "ERROR: wizard-workbench not found."
    echo "Either set WIZARD_WORKBENCH_ROOT=/absolute/path/to/wizard-workbench"
    echo "or clone it next to this repo:"
    echo "  git clone https://github.com/PostHog/wizard-workbench.git ../wizard-workbench"
    exit 1
  }
fi

APP="${1:-basic-integration/next-js/15-app-router-todo}"
APP_SRC="$WORKBENCH_ROOT/apps/$APP"

if [ ! -d "$APP_SRC" ]; then
  echo "ERROR: App not found: $APP_SRC"
  echo "Available apps:"
  ls -d "$WORKBENCH_ROOT"/apps/*/* 2>/dev/null | sed "s|$WORKBENCH_ROOT/apps/||"
  exit 1
fi

# Load .env from workbench if it exists (for POSTHOG_PERSONAL_API_KEY)
if [ -f "$WORKBENCH_ROOT/.env" ]; then
  set -a
  source "$WORKBENCH_ROOT/.env"
  set +a
fi

API_KEY="${POSTHOG_PERSONAL_API_KEY:-}"
if [ -z "$API_KEY" ]; then
  echo "ERROR: POSTHOG_PERSONAL_API_KEY not set"
  echo "Set it in your environment or in $WORKBENCH_ROOT/.env"
  exit 1
fi

# Prefer the wizard's own env var names; keep the old spellings working.
PROJECT_ID="${POSTHOG_WIZARD_PROJECT_ID:-${POSTHOG_PROJECT_ID:-}}"

# Without --region the wizard races /api/users/@me/ across both clouds (f9215b37).
REGION="${POSTHOG_WIZARD_REGION:-${POSTHOG_REGION:-}}"

# ── Build & Pack ────────────────────────────────────────────────────────────
# Build the CI variant (NODE_ENV=ci): identical to the published build except
# IS_PRODUCTION_BUILD is false, so --ci is enabled. The published build disables
# --ci, which this non-interactive smoke test depends on.
echo "==> Building wizard (CI variant)..."
cd "$WIZARD_ROOT"
pnpm build:ci

echo "==> Packing wizard..."
PACK_FILE=$(pnpm pack --pack-destination /tmp 2>/dev/null | tail -1)
PACK_PATH="$PACK_FILE"
echo "    Pack: $PACK_FILE"

# ── Copy app to temp dir ────────────────────────────────────────────────────
WORK_DIR=$(mktemp -d /tmp/wizard-smoke.XXXXXX)
trap 'rm -rf "$WORK_DIR" /tmp/wizard-bin.*' EXIT

echo "==> Copying $APP to $WORK_DIR..."
cp -r "$APP_SRC/." "$WORK_DIR/"

# Init git (wizard requires it)
cd "$WORK_DIR"
git init -q
git add -A
git config user.email "smoke-test@test.local"
git config user.name "Smoke Test"
git commit -q -m "init"

# ── Install app deps ────────────────────────────────────────────────────────
echo "==> Installing app dependencies..."
if [ -f pnpm-lock.yaml ]; then
  pnpm install --no-frozen-lockfile --ignore-scripts 2>&1 | tail -3
elif [ -f package-lock.json ]; then
  npm install --ignore-scripts 2>&1 | tail -3
else
  npm install --ignore-scripts 2>&1 | tail -3
fi

# ── Install wizard from tarball (isolated, like npx would) ────────────────
echo "==> Installing wizard from tarball..."
WIZARD_DIR=$(mktemp -d /tmp/wizard-bin.XXXXXX)
(cd "$WIZARD_DIR" && npm init -y --silent >/dev/null 2>&1 && npm install --ignore-scripts "$PACK_PATH" 2>&1 | tail -3)

WIZARD_BIN="$WIZARD_DIR/node_modules/.bin/wizard"
if [ ! -f "$WIZARD_BIN" ]; then
  echo "ERROR: wizard binary not found at $WIZARD_BIN after install"
  exit 1
fi

# ── Run wizard in CI mode ───────────────────────────────────────────────────
echo "==> Running wizard in CI mode..."
echo "    App:        $APP"
echo "    Dir:        $WORK_DIR"
if [ -n "$PROJECT_ID" ]; then
  echo "    Project ID: $PROJECT_ID"
fi
if [ -n "$REGION" ]; then
  echo "    Region:     $REGION"
fi
echo ""

CMD=(
  "$WIZARD_BIN"
  --ci
  --api-key "$API_KEY"
  --install-dir "$WORK_DIR"
  --debug
)

if [ -n "$PROJECT_ID" ]; then
  CMD+=(--project-id "$PROJECT_ID")
fi

if [ -n "$REGION" ]; then
  CMD+=(--region "$REGION")
fi

"${CMD[@]}"

EXIT_CODE=$?

echo ""
if [ $EXIT_CODE -eq 0 ]; then
  echo "==> Smoke test PASSED"

  # Quick sanity checks
  echo "==> Post-install checks:"
  if grep -q "posthog" "$WORK_DIR/package.json"; then
    echo "    [PASS] posthog found in package.json"
  else
    echo "    [FAIL] posthog NOT found in package.json"
    EXIT_CODE=1
  fi
else
  echo "==> Smoke test FAILED (exit code $EXIT_CODE)"
fi

exit $EXIT_CODE
