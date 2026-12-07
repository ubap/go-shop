#!/usr/bin/env bash
set -euo pipefail

: "${REMOTE_HOST:?Set REMOTE_HOST}"
: "${REMOTE_PATH:?Set REMOTE_PATH}"

REMOTE_USER="${REMOTE_USER:-root}"
REMOTE_PORT="${REMOTE_PORT:-22}"
SSH_KEY="${SSH_KEY:-}"
TARGET_OS="${TARGET_OS:-linux}"
TARGET_ARCH="${TARGET_ARCH:-amd64}"
BINARY_NAME="${BINARY_NAME:-goShop}"
STOP_CMD="${STOP_CMD:-}"
START_CMD="${START_CMD:-}"

OUT="target/${BINARY_NAME}-${TARGET_OS}-${TARGET_ARCH}"
KEY_OPTS=()
if [[ -n "${SSH_KEY}" ]]; then
  KEY_OPTS=(-i "${SSH_KEY}")
fi

echo "==> Building ${OUT} (${TARGET_OS}/${TARGET_ARCH})..."
mkdir -p target
CGO_ENABLED=0 GOOS="${TARGET_OS}" GOARCH="${TARGET_ARCH}" go build -o "${OUT}" -ldflags="-s -w" .

if [[ -n "${STOP_CMD}" ]]; then
  echo "==> Stopping service..."
  ssh -p "${REMOTE_PORT}" ${KEY_OPTS[@]+"${KEY_OPTS[@]}"} "${REMOTE_USER}@${REMOTE_HOST}" "${STOP_CMD}"
fi

echo "==> Uploading to ${REMOTE_HOST}:${REMOTE_PATH%/}/${BINARY_NAME}..."
scp -P "${REMOTE_PORT}" ${KEY_OPTS[@]+"${KEY_OPTS[@]}"} "${OUT}" "${REMOTE_USER}@${REMOTE_HOST}:${REMOTE_PATH%/}/${BINARY_NAME}"

if [[ -n "${START_CMD}" ]]; then
  echo "==> Starting service..."
  ssh -p "${REMOTE_PORT}" ${KEY_OPTS[@]+"${KEY_OPTS[@]}"} "${REMOTE_USER}@${REMOTE_HOST}" "${START_CMD}"
fi

echo "✅ Deployment finished!"
