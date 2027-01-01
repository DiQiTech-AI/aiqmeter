#!/usr/bin/env bash
set -euo pipefail

# Build Expo Web static output and publish it to DiQiTech-AI/aiqmeter-web (GitHub Pages)
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET_REPO="${AIQMETER_WEB_REPO:-https://github.com/DiQiTech-AI/aiqmeter-web.git}"
CNAME_DOMAIN="${AIQMETER_WEB_CNAME:-aiqmeter.diqitech.ai}"
STAGE_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "$STAGE_DIR"
}
trap cleanup EXIT

echo "[1/3] Exporting Expo Web static bundle..."
cd "$REPO_ROOT"
EXPO_NO_TELEMETRY=1 npm run web:export

echo "[2/3] Preparing GitHub Pages bundle for ${CNAME_DOMAIN}..."
git clone --depth 1 "$TARGET_REPO" "$STAGE_DIR"
find "$STAGE_DIR" -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
cp -R "$REPO_ROOT/apps/mobile/dist/." "$STAGE_DIR/"
touch "$STAGE_DIR/.nojekyll"
printf "%s\n" "$CNAME_DOMAIN" > "$STAGE_DIR/CNAME"
cp "$STAGE_DIR/index.html" "$STAGE_DIR/404.html"
printf "User-agent: *\nAllow: /\n" > "$STAGE_DIR/robots.txt"

echo "[3/3] Committing and pushing to ${TARGET_REPO}..."
cd "$STAGE_DIR"
git add -A
if git diff --cached --quiet; then
  echo "No web output changes to publish."
  exit 0
fi
COMMIT_SHA="$(git -C "$REPO_ROOT" rev-parse --short HEAD)"
git commit -m "deploy: sync AIQMeter Web App from aiqmeter@${COMMIT_SHA}"
git push origin main
echo "Published https://${CNAME_DOMAIN} cleanly."
