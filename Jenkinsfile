// Deploy CMS (pengaturan game, file, riwayat leaderboard) ke server Jenkins ini (139.190.100.174).
// Jenkins jalan di server yang sama dan memakai Docker host lewat /var/run/docker.sock.
// Di server (bukan di repo), chmod 600:
//   /home/sochuk/minigame/secrets.env = POSTGRES_PASSWORD, DATABASE_URL (host "db"), SCORE_KEY
//   /home/sochuk/minigame/pgpass      = password PostgreSQL saja (dibaca container database)
// Container: minigame-db (postgres, alias "db", tanpa port publik) dan minigame-cms (alias "cms"),
// keduanya di network "minigame". Caddy meneruskan cms.<host> ke minigame-cms.
// Volume yang WAJIB disimpan: minigame-pgdata (database) dan minigame-cms-data (password admin).
pipeline {
  agent any
  options { disableConcurrentBuilds(); timestamps() }
  environment {
    APP_DIR  = '/home/sochuk/minigame'
    IMAGE    = 'minigame-cms'
    NAME     = 'minigame-cms'
    GAME_URL = 'https://game.139-190-100-174.sslip.io'   // alamat game untuk link billboard
  }
  stages {
    stage('Build image') {
      steps { sh 'docker build -t $IMAGE:$BUILD_NUMBER -t $IMAGE:latest .' }
    }
    stage('Database') {
      steps {
        sh '''
          docker network inspect minigame >/dev/null 2>&1 || docker network create minigame
          if ! docker inspect minigame-db >/dev/null 2>&1; then
            docker run -d --name minigame-db --restart unless-stopped --network minigame --network-alias db \
              -e POSTGRES_USER=minigame -e POSTGRES_DB=minigame -e POSTGRES_PASSWORD_FILE=/run/pgpass \
              -v $APP_DIR/pgpass:/run/pgpass:ro -v minigame-pgdata:/var/lib/postgresql/data \
              --memory 256m --log-opt max-size=10m --log-opt max-file=3 \
              --health-cmd 'pg_isready -U minigame -d minigame' --health-interval 10s --health-retries 10 \
              postgres:17-alpine >/dev/null
          fi
          docker start minigame-db >/dev/null 2>&1 || true
          for i in $(seq 1 30); do
            [ "$(docker inspect -f '{{.State.Health.Status}}' minigame-db)" = "healthy" ] && { echo "database: sehat"; exit 0; }
            sleep 2
          done
          echo "database tidak sehat"; docker logs --tail 40 minigame-db; exit 1
        '''
      }
    }
    stage('Deploy') {
      steps {
        sh '''
          run() {
            docker rm -f $NAME >/dev/null 2>&1 || true
            docker run -d --name $NAME --restart unless-stopped --network minigame --network-alias cms \
              -e GAME_URL=$GAME_URL \
              -v $APP_DIR/secrets.env:/run/minigame.env:ro -v minigame-cms-data:/app/data \
              --memory 256m --log-opt max-size=10m --log-opt max-file=3 \
              --entrypoint sh "$1" -c 'set -a; . /run/minigame.env; set +a; exec node server.js' >/dev/null
          }
          healthy() {
            for i in $(seq 1 45); do
              s=$(docker inspect -f '{{.State.Health.Status}}' $NAME 2>/dev/null)
              [ "$s" = "healthy" ] && return 0; sleep 2
            done; return 1
          }
          prev=$(docker inspect -f '{{.Image}}' $NAME 2>/dev/null || true)
          run $IMAGE:$BUILD_NUMBER
          if healthy; then docker logs --tail 5 $NAME; echo "cms: sehat ($IMAGE:$BUILD_NUMBER)"; exit 0; fi
          docker logs --tail 40 $NAME || true
          if [ -n "$prev" ]; then echo "cms tidak sehat, kembali ke versi sebelumnya"; run "$prev"; healthy || true; fi
          exit 1
        '''
      }
    }
  }
  post {
    success { sh 'docker image prune -f --filter "until=168h" >/dev/null || true' }
  }
}
