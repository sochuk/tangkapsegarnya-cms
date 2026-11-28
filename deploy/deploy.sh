#!/bin/sh
# Build and (re)start this app on primgas-dev-int, with automatic rollback if the new container is not healthy.
# Used by the Jenkinsfile; can also be run by hand on the server: sh deploy/deploy.sh <image> <container>
set -eu
IMAGE="$1"; CONTAINER="$2"
cd "$(dirname "$0")"

# keep the running version so we can roll back (docker-cleanup.sh only prunes untagged images)
if docker image inspect "$IMAGE:latest" >/dev/null 2>&1; then docker tag "$IMAGE:latest" "$IMAGE:previous"; fi

docker compose build --pull
docker compose up -d

echo "Menunggu $CONTAINER sehat..."
i=0
while [ $i -lt 45 ]; do
  s=$(docker inspect -f '{{.State.Health.Status}}' "$CONTAINER" 2>/dev/null || echo missing)
  if [ "$s" = healthy ]; then echo "$CONTAINER sehat."; exit 0; fi
  i=$((i + 1)); sleep 2
done

echo "$CONTAINER tidak sehat setelah 90 detik. Log terakhir:"
docker logs --tail 50 "$CONTAINER" || true
if docker image inspect "$IMAGE:previous" >/dev/null 2>&1; then
  echo "Rollback ke versi sebelumnya..."
  docker tag "$IMAGE:previous" "$IMAGE:latest"
  docker compose up -d --no-build --force-recreate
fi
exit 1
