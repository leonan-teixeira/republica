#!/usr/bin/env bash
# Deploy do República no servidor. Chamado pelo GitHub Actions via SSH (forced command)
# ou à mão: sudo /usr/local/sbin/republica-deploy
#
# Instale uma cópia fora do repositório (assim um push não muda o que roda como root):
#   install -m 755 -o root -g root deploy/republica-deploy.sh /usr/local/sbin/republica-deploy
set -euo pipefail

REPO=/root/republica
WEB_ROOT=/var/www/republica
SERVICE=republica-server
API_URL=https://apirep.pokevortex.com.br
HEALTH_URL=http://127.0.0.1:3001/health
NODE_BIN=/opt/node-v26.13.1-linux-x64/bin
BRANCH=main

export PATH="$NODE_BIN:$PATH"

# Um deploy por vez.
exec 9>/run/republica-deploy.lock
flock -n 9 || { echo "outro deploy em andamento"; exit 1; }

log() { echo "[deploy $(date -u +%H:%M:%S)] $*"; }

cd "$REPO"
before=$(git rev-parse HEAD)
log "commit atual: $before"

if [ "${NO_PULL:-0}" = "1" ]; then
  # Reconstrói o commit atual sem buscar nada (usado para voltar a uma versão anterior).
  target=$before
  log "NO_PULL=1: reconstruindo $target"
else
  git fetch --quiet origin "$BRANCH"
  target=$(git rev-parse "origin/$BRANCH")
  if [ "$before" = "$target" ]; then
    log "nada novo em origin/$BRANCH"
    exit 0
  fi
  # Só avança (nunca descarta commits locais). Se divergir, falha e pede intervenção.
  git merge --ff-only --quiet "origin/$BRANCH"
  log "atualizado para: $target"
fi

log "npm ci"
npm ci --no-audit --no-fund --loglevel=error

log "build do site"
VITE_SERVER_URL="$API_URL" npm run --silent build:web

# Troca os arquivos do site de uma vez.
staging="$WEB_ROOT.new"
rm -rf "$staging"
cp -r apps/web/dist "$staging"
chmod -R a+rX "$staging"
rm -rf "$WEB_ROOT.old"
[ -d "$WEB_ROOT" ] && mv "$WEB_ROOT" "$WEB_ROOT.old"
mv "$staging" "$WEB_ROOT"

log "reiniciando $SERVICE (salas voltam pausadas)"
systemctl restart "$SERVICE"

for i in $(seq 1 30); do
  if curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1; then
    log "saudável após ${i}s. Deploy de $target concluído."
    exit 0
  fi
  sleep 1
done

log "ERRO: $SERVICE não respondeu em 30s. Veja: journalctl -u $SERVICE -n 100"
log "Para voltar: faça git revert do commit e push (dispara novo deploy),"
log "ou no servidor: cd $REPO && git reset --hard $before e rode este script com NO_PULL=1."
exit 1
