#!/bin/bash
# Once: adds the machine "embed" to the tailnet. Prints a link to open in a browser and waits until it has been used.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p state models
docker compose run --rm -T --no-deps --name clipkura-embed-login --entrypoint sh tailscale -c '
  tailscaled --socket=/tmp/tailscaled.sock --statedir=/state --tun=userspace-networking 2>/tmp/log &
  for _ in $(seq 50); do [ -S /tmp/tailscaled.sock ] && break; sleep 0.1; done
  tailscale --socket=/tmp/tailscaled.sock up --hostname=embed --accept-dns=false &&
    tailscale --socket=/tmp/tailscaled.sock status --self --peers=false'
