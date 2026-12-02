#!/bin/bash
set -e

for directory in '/opt/Pegolotti ADE' /opt/pegolotti-ade; do
  if [ -f "$directory/chrome-sandbox" ]; then
    chmod 4755 "$directory/chrome-sandbox" || true
  fi
done
