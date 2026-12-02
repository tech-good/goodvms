#!/bin/sh
# Starts the built app and worker for the end-to-end tests, with fresh keys,
# against the test database and test inbox (npm run db:test:up).
set -eu
cd "$(dirname "$0")/../.."
mkdir -p test-results
export VMS_KEY_FILE="$PWD/test-results/e2e-keys.json"
rm -f "$VMS_KEY_FILE"
node dist/cli.mjs keys generate --out "$VMS_KEY_FILE" >/dev/null
node dist/cli.mjs migrate
node dist/worker.mjs &
worker=$!
trap 'kill $worker 2>/dev/null || true' EXIT INT TERM
node dist/app.mjs
