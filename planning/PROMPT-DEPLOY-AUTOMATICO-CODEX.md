# Prompt para o Codex: configurar deploy automático

Cole o texto abaixo no Codex conectado ao servidor. Antes, faça `git pull` em `/root/republica`
para que `deploy/republica-deploy.sh` e `.github/workflows/deploy.yml` existam lá.

---

Configure o deploy automático do República no servidor onde ele já está implantado
(repositório em `/root/republica`, serviço `republica-server`, site em `/var/www/republica`).
O GitHub Actions (`.github/workflows/deploy.yml`) roda os testes a cada push na `main` e, se passarem,
conecta por SSH e o servidor executa `/usr/local/sbin/republica-deploy`.
Confirme comigo antes de qualquer ação destrutiva. Não altere o código do jogo.

## Tarefas

1. **Atualizar o repositório**: `cd /root/republica && git pull --ff-only`. Confira que existem
   `deploy/republica-deploy.sh` e `.github/workflows/deploy.yml`.

2. **Instalar o script** fora do repositório (assim um push não muda o que roda como root):
   `install -m 755 -o root -g root deploy/republica-deploy.sh /usr/local/sbin/republica-deploy`.
   Leia o script e confira se os caminhos no topo batem com esta instalação
   (`REPO`, `WEB_ROOT`, `SERVICE`, `API_URL`, `HEALTH_URL`, `NODE_BIN`). Se algum não bater,
   ajuste só a cópia em `/usr/local/sbin` e me diga o que mudou.

3. **Chave SSH exclusiva para o deploy**
   - Gere um par novo ed25519 sem senha só para isso (por exemplo em `/root/republica-deploy/github_deploy`).
   - Em `/root/.ssh/authorized_keys`, adicione a chave pública **restrita**, numa linha só:
     `command="/usr/local/sbin/republica-deploy",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty,restrict ssh-ed25519 AAAA... github-deploy-republica`
     Assim a chave só consegue rodar o deploy; qualquer outro comando é ignorado.
   - Confirme que o `sshd` aceita login por chave para root (`PermitRootLogin prohibit-password` ou
     `forced-commands-only`). Não abra login por senha. Se precisar mudar o `sshd_config`, me pergunte antes.
   - Teste localmente: `ssh -i /root/republica-deploy/github_deploy root@localhost qualquercoisa`
     deve rodar o deploy (e dizer "nada novo em origin/main").

4. **Teste o script à mão**: `NO_PULL=1 /usr/local/sbin/republica-deploy`. Deve reconstruir o site,
   reiniciar o serviço e terminar com "saudável". Confira o site no navegador e que as salas voltaram pausadas.

5. **Me entregue, para eu colocar nos segredos do GitHub** (Settings → Secrets and variables → Actions):
   - `DEPLOY_HOST`: IP ou nome do servidor para SSH.
   - `DEPLOY_USER`: `root`.
   - `DEPLOY_KNOWN_HOSTS`: saída de `ssh-keyscan -t ed25519 <host>` (confira a impressão digital com
     `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`).
   - `DEPLOY_SSH_KEY`: o conteúdo da chave **privada**. Mostre-a só uma vez, avise que é segredo e,
     depois que eu confirmar que copiei, apague o arquivo privado do servidor.

## O que não fazer

- Não use a chave SSH pessoal de ninguém nem uma chave sem `command=` restrito.
- Não grave segredos no repositório.
- Não habilite login por senha no SSH.

## Ao terminar

Resuma o que foi criado, a linha adicionada ao `authorized_keys` (só a parte de opções, sem a chave),
o resultado do teste manual e qualquer ajuste feito no script.
