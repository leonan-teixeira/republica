# Prompt para o Codex: subir o República em um servidor

Cole o texto abaixo no Codex, na raiz do repositório (ou na pasta onde ele vai clonar).
Troque os trechos entre `<...>` antes de colar.

---

Você vai colocar o projeto "República" em produção de teste em um servidor Linux e deixar o repositório Git configurado.
Trabalhe com cuidado e confirme comigo antes de qualquer ação destrutiva (apagar banco, `git push --force`, mudar firewall em produção, apagar dados).

## Contexto do projeto

- Monorepo npm workspaces (TypeScript): `apps/server` (Node + Socket.IO), `apps/web` (React + Vite), `packages/*`.
- Os pacotes internos exportam `.ts` direto, então o servidor roda com `tsx` (não há build do servidor). `tsx` é dependência de desenvolvimento do repositório: instale com `npm ci` (sem `--omit=dev`).
- Node: use a versão LTS atual. Rode `npm ci`, `npm test` e `npm run typecheck` e confirme que tudo passa antes de subir (devem passar 325 testes).
- Documentação de regras e contratos: `planning/` (leia `planning/AGENTS.md` e `planning/04-DADOS-E-CONTRATOS.md`, principalmente "Suposições do Marco 8", que descreve operação e variáveis).

## Variáveis de ambiente do servidor

- `PORT` (padrão 3001).
- `DATABASE_URL`: URL do PostgreSQL. Sem ela o servidor usa memória e perde tudo ao reiniciar. As tabelas são criadas sozinhas no primeiro start.
- `REPUBLICA_SECONDS_PER_MONTH`: segundos reais por mês de jogo. Padrão 120. Para o primeiro teste com amigos use 30.
- `CORS_ORIGIN`: origem(ns) do site, separadas por vírgula, por exemplo `https://republica.pokevortex.com.br`. O padrão só aceita `http://localhost:5173`.
- `METRICS_TOKEN`: token para proteger `GET /metrics` (gere um aleatório longo).
- `LOG_LEVEL`: `info`.

O frontend lê a URL do servidor em tempo de build pela variável `VITE_SERVER_URL` (se ausente, usa `http://<host da página>:3001`). Em produção defina `VITE_SERVER_URL=https://<meu-dominio-ou-subdominio-da-api>` antes de `npm run build:web`.

## Tarefas

1. **Banco de dados (PostgreSQL)**
   - Instale ou use um PostgreSQL (versão 15 ou superior). Crie um banco `republica` e um usuário `republica` com senha forte gerada por você, com permissão só nesse banco.
   - Monte a `DATABASE_URL` e guarde em um arquivo de ambiente do servidor (por exemplo `/etc/republica.env`, modo 600, dono do usuário que roda o serviço). Nunca coloque senhas no Git nem em logs.
   - Não crie tabelas à mão: o servidor cria o esquema ao iniciar. Depois do primeiro start, confirme que existem as tabelas `rooms`, `participants`, `matches`, `game_events`, `command_receipts`.
   - Configure backup diário com `pg_dump` (retenção de 7 dias, fora do diretório do app) e teste uma restauração em um banco temporário. Existe também `npm run backup -- arquivo.json` / `npm run restore -- arquivo.json`, que exporta e restaura as salas; o arquivo contém segredos (modo 600).

2. **Servidor do jogo**
   - Crie um usuário de sistema sem login para rodar o serviço.
   - Serviço systemd `republica-server`: diretório do repositório, `EnvironmentFile=/etc/republica.env`, comando `npx tsx apps/server/src/main.ts`, `Restart=on-failure`, `KillSignal=SIGTERM` e `TimeoutStopSec=30` (o servidor trata SIGTERM com desligamento limpo que grava o estado).
   - Rode **uma única instância**. O jogo mantém cada sala em um processo e não há roteamento entre servidores.
   - Depois de subir, confira `GET /health` e que o log mostra `server.listening` com `storage: postgres`.

3. **Frontend**
   - `VITE_SERVER_URL=apirep.pokevortex.com.br npm run build:web` e sirva `apps/web/dist` como site estático.

4. **Proxy reverso e TLS**
   - Nginx (ou Caddy) com HTTPS (Let's Encrypt) para `republica.pokevortex.com.br`: site estático do `dist` e proxy do servidor Socket.IO com suporte a WebSocket (cabeçalhos `Upgrade` e `Connection`, `proxy_read_timeout` alto, por exemplo 3600s) para `127.0.0.1:3001`.
   - Pode ser um subdomínio para a API (`apirep.pokevortex.com.br`); nesse caso use essa URL em `VITE_SERVER_URL` e em `CORS_ORIGIN` coloque a URL do site.
   - A porta 3001 não deve ficar aberta para a internet; só 80 e 443 (e SSH).
   - Não exponha `/metrics` sem o `METRICS_TOKEN`.

5. **Git**
   - O diretório ainda não é um repositório Git. Rode `git init -b main`.
   - Confira o `.gitignore` (deve ignorar `node_modules`, `dist`, arquivos `.env*`, `*.json` de backup, logs). Antes do primeiro commit, rode uma busca por segredos (senhas, tokens, `DATABASE_URL`) e me mostre o resultado.
   - Faça o commit inicial em português, curto e claro (por exemplo "República: Marcos 1 a 8"). A pasta `.claude/` é configuração local de ferramenta: pergunte-me se deve entrar no repositório.
   - Remoto: `https://github.com/leonan-teixeira/republica.git`. Configure o `origin` e faça `git push -u origin main`. Se o remoto pedir autenticação, use chave SSH ou token que eu fornecer; não grave credenciais no repositório.

6. **Verificação final (me entregue o resultado de cada item)**
   - `https://republica.pokevortex.com.br` abre a tela inicial.
   - Criar sala com um nome, entrar com 3 outros navegadores usando o código, iniciar a partida (mínimo 4 jogadores, máximo 6) e ver o calendário andando.
   - Reiniciar o serviço (`systemctl restart republica-server`) e confirmar que a sala volta **pausada**, com o mesmo estado, e que os jogadores reconectam.
   - `GET /health` retorna `ok`; `GET /metrics` retorna 401 sem token e 200 com token.
   - Logs não mostram tokens, códigos de sala nem texto de chat.
   - Um backup foi gerado e restaurado com sucesso em banco temporário.

## O que não fazer

- Não rode mais de uma instância do servidor.
- Não use `DATABASE_URL` sem senha nem com o usuário administrador do Postgres.
- Não coloque segredos em arquivos versionados, em scripts ou nos logs.
- Não altere o código do jogo. Se algo no código impedir o deploy, descreva o problema e me pergunte.

## Ao terminar

Resuma: o que foi criado (usuários, serviço, arquivos de configuração, caminhos), as URLs, onde ficam os backups, como reiniciar, como ver logs, e qualquer ponto em que você precisou adivinhar.
