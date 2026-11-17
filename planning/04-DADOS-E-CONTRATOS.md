# Dados e contratos

## 1. Entidades de domínio

| Entidade | Responsabilidade |
|---|---|
| Room | Código, dono operacional, configuração e lobby |
| Match | Partida, relógio, versão e estado |
| Participant | Relação entre usuário, sala e conexão |
| Character | Personagem persistente durante a partida |
| OfficeAssignment | Cargo, ocupante e período |
| Region | Indicadores e população virtual |
| CardDefinition | Modelo versionado de carta |
| CardInstance | Carta concreta e destinatário |
| Project | Execução, custo, marcos e responsáveis |
| Bill | Projeto de lei e tramitação |
| LegislativeVote | Janela, escolhas e resultado |
| Agreement | Promessas e contrapartidas |
| CorruptionScheme | Envolvimento clandestino |
| Investigation | Processo, evidências e decisão |
| Election | Candidaturas, campanha e resultado |
| FeedPost | Notícia, opinião ou comunicado |
| ScheduledEvent | Consequência futura |
| GameEvent | Fato imutável ocorrido |
| CommandReceipt | Resultado de comando já processado |

## 2. Tabelas iniciais

### rooms

- id: UUID.
- code: string única.
- owner_user_id.
- status.
- config: JSONB.
- created_at.
- updated_at.

### participants

- id: UUID.
- room_id.
- user_id.
- character_id.
- reconnect_token_hash.
- last_seen_at.
- disconnected_at.

Unicidade por room_id e user_id.

### matches

- id: UUID.
- room_id.
- status.
- rules_version.
- content_version.
- state_version.
- game_time_ms.
- paused.
- state_json: JSONB.
- seed_encrypted.
- rng_position.
- updated_at.

state_json é a fonte canônica da simulação no MVP.
Não manter cópias concorrentes de indicadores em tabelas sem regra clara.

### game_events

- id: UUID.
- match_id.
- sequence: bigint.
- game_time_ms.
- type.
- payload: JSONB.
- visibility.
- audience_ids: JSONB.
- created_at.

Unicidade por match_id e sequence.

### scheduled_events

- id: UUID.
- match_id.
- due_at_game_time_ms.
- priority.
- insertion_sequence.
- type.
- payload: JSONB.
- status.
- executed_event_id.

### command_receipts

- match_id.
- actor_participant_id.
- command_id.
- payload_hash.
- result: JSONB.
- created_at.

Unicidade por match_id, actor_participant_id e command_id.

Outras entidades podem começar dentro de state_json.
Normalizar somente quando houver necessidade de consulta ou escala.

## 3. Tipos compartilhados

```ts
type Office =
  | "PRESIDENT"
  | "CHAMBER"
  | "SENATE"
  | "COURT"
  | "ECONOMY"
  | "PUBLIC_SERVICES";

type Visibility =
  | "PUBLIC"
  | "PARTICIPANT"
  | "INSTITUTION"
  | "SERVER_ONLY";

interface CommandEnvelope<T> {
  commandId: string;
  matchId: string;
  type: string;
  payload: T;
}

interface CommandResult {
  commandId: string;
  accepted: boolean;
  stateVersion: number;
  error?: {
    code: string;
    message: string;
  };
}

interface GameEvent<T = unknown> {
  id: string;
  matchId: string;
  sequence: number;
  gameTimeMs: number;
  type: string;
  visibility: Visibility;
  payload: T;
}
```

Tipos TypeScript não substituem validação de entrada em runtime.
Usar schemas para mensagens HTTP, sockets e conteúdo.

actorId é resolvido pela sessão autenticada.
Não incluí-lo como autoridade no envelope enviado pelo cliente.

## 4. Comandos

| Comando | Permissão |
|---|---|
| card.respond | Destinatário da carta |
| bill.propose | Cargo habilitado |
| bill.schedule | Presidência da casa correspondente |
| bill.amend | Papel habilitado na etapa |
| vote.cast | Participante autorizado |
| bill.sanction | Presidente |
| bill.veto | Presidente |
| project.start | Executor autorizado |
| project.cancel | Executor autorizado |
| budget.allocate | Cargo e autorização orçamentária |
| agreement.offer | Participante envolvido |
| agreement.accept | Destinatário |
| investigation.open | Cargo ou carta habilitante |
| court.vote | Membro habilitado |
| feed.publish | Personagem ativo |
| election.register | Elegível e dentro do prazo |
| campaign.act | Candidato e recurso disponível |
| pause.vote | Humano conectado |
| continuation.vote | Participante ao fim do mandato |

## 5. Eventos

- match.started.
- clock.paused.
- clock.resumed.
- card.delivered.
- card.expired.
- bill.proposed.
- bill.amended.
- vote.opened.
- vote.recorded.
- vote.closed.
- bill.sanctioned.
- bill.vetoed.
- budget.reserved.
- budget.spent.
- project.started.
- project.completed.
- project.cancelled.
- crisis.started.
- crisis.resolved.
- scheme.accepted.
- evidence.created.
- investigation.opened.
- investigation.concluded.
- population.updated.
- feed.created.
- election.opened.
- election.closed.
- office.assigned.
- match.ended.

Adicionados no Marco 2:
- card.responded (privado).
- card.voided (privado): outro gabinete já assumiu a crise.
- budget.released: cancelamento, com reembolso e multa.
- budget.shortfall: despesas do mês acima do saldo.
- economy.monthly: fechamento mensal (receita, custo base, manutenção).
- region.updated: mudança de indicador regional, com fonte e autor.
- feed.created: notícia gerada por modelo de texto, sempre com `source`.

Adicionados no Marco 3 (todos públicos: a tramitação é transparente):
- bill.proposed: protocolo, com autoria, termos estruturados e prazo de pauta.
- vote.opened: pauta aberta; traz a tendência qualitativa de cada bancada.
- vote.recorded: apoio público da presidência da casa (`kind: PUBLIC_SUPPORT`).
- vote.closed: voto de cada bancada, placar, aprovação e próxima etapa.
- bill.amended: emenda do Senado, com termos antes e depois, versão e devoluções.
- bill.archived: arquivamento por falta de pauta no prazo (`reason: NO_AGENDA`).
- bill.sanctioned: sanção (`auto`, `funded`); bill.vetoed: veto.
- bill.program_completed: o programa da lei terminou e rendeu serviços na região.
- budget.reserved / budget.spent passam a aceitar `billId` no lugar de `projectId`.

Comandos do Marco 3: bill.propose, bill.schedule, bill.support, bill.amend,
bill.sanction, bill.veto. Todos os eventos de etapa trazem `stage` e
`deadlineAtGameTimeMs`, para o cliente nunca recalcular prazos.

Adicionados no Marco 4 (todos públicos):
- population.updated: pesquisa mensal (indicadores, condições por região, aprovação e confiança de cada personagem).
- indicator.updated: mudança de indicador nacional, com causa.
- communication.published: comunicado por modelo, com variação de confiança.
- promise.made / promise.kept / promise.broken.
- feed.created ganha as categorias PRAISE (elogio) e referencia pesquisas (`source.type: population`).
Comando: feed.publish.

Adicionados no Marco 5:
- scheme.accepted (privado ao dono): registro do esquema, com conduta e vantagem.
- evidence.created (SERVER_ONLY): evidência oculta; nunca sai do servidor, nem para o dono.
- resources.updated (privado): influência e recursos pessoais do próprio jogador. Emitido na largada (valor inicial) e a cada mudança.
- scheme.reported (público, anônimo): denúncia de tentativa de suborno.
- suspicion.raised, investigation.opened, evidence.revealed (públicos): suspeita, investigação, nova evidência anexada.
- court.vote_recorded (privado ao voto): fica reservado até a decisão.
- investigation.concluded (público): decisão do colegiado, com votos e consequências.
- scheme.exposed (público): o esquema e o valor só aparecem após condenação.
Comandos: investigation.open, court.vote.

Adicionados no Marco 6:
- election.opened, candidacy.registered, election.candidacies_closed (públicos).
- campaign.acted (público) e campaign.units (privado: recursos de campanha do próprio jogador).
- election.poll (público): estimativas com margem de erro.
- election.closed (público): totais por candidato e por região, vencedor e desempate.
- office.assigned (de novo, seis eventos) e term.started: o mandato seguinte começa.
Comandos: election.register, campaign.act.

Adicionados no Marco 7:
- objective.assigned: objetivo pessoal (público para todos; secreto só para o dono).
- indicator.updated também vem de cartas e crises, sempre com a causa.
- collapse.risk (público): aviso de indicador crítico, com meses seguidos.
- term.summary (público): resumo parcial do mandato, sem o objetivo pessoal.
- continuation.opened / continuation.voted / continuation.decided (públicos): votação da sala.
- match.ended (público): resumo final, com objetivos revelados.
- card.delivered passa a existir também para cartas recorrentes de cargo.
Comando: continuation.vote.

Adicionados no Marco 8:
- agent.took_over / agent.released (públicos): um agente virtual assumiu ou devolveu um cargo.
- agent.acted (privado ao dono): o que o agente fez em nome do jogador, em texto.
- Código de erro SERVER_UNAVAILABLE: o servidor não conseguiu gravar ou a sala está com outro processo.

Eventos privados só são serializados para públicos autorizados.

### Suposições do Marco 2

- Dinheiro é guardado em centésimos de crédito (inteiros). O texto mostra créditos.
- A reserva do projeto é consumida por inteiro na conclusão (um único marco).
- O hospital também é elegível ao Presidente: com 4 jogadores o Ministério de
  Serviços Públicos é virtual e ninguém humano receberia a carta.
- Cargos virtuais não recebem cartas até existirem agentes virtuais.
- Resposta a crise é um projeto curto (reserva, posição de trabalho, conclusão).
  O primeiro gabinete que responde assume; as demais cartas viram `card.voided`.
- Insuficiência de caixa registra `budget.shortfall` e zera o saldo. A suspensão
  de programas opcionais ainda não existe.
- O limite de cinco cartas por gabinete ainda não existe.
- Marcos de `tick`: o motor processa um evento vencido por vez, sempre o mais
  antigo, de modo que eventos agendados durante o processamento entram na ordem.

### Suposições do Marco 3

- Cargos que protocolam: Presidente, Câmara, Senado, Economia, Serviços Públicos
  (o STF não legisla). Limite de 2 projetos abertos por autor.
- Termos estruturados: setor (3), região (5), investimento (5, 10 ou 15 créditos),
  duração (3, 6 ou 12 meses). A justificativa é texto livre, mostrada como está,
  sem efeito mecânico. Contrapartida e acordos ficam para um marco posterior.
- Efeito da lei: ao sancionar, reserva o investimento (mesma regra de reserva dos
  projetos, sem posição de trabalho) e, ao fim da duração, soma serviços públicos
  na região: `round(créditos × 0,75 × fator da duração)`, com fator 0,8 / 1 / 1,3.
- Sanção sem verba: a Presidência é impedida (pode vetar). Na sanção automática
  a lei vigora sem programa (`funded: false`) e nada é gasto.
- Pauta: só a presidência da casa abre a votação, uma por vez por casa. Janela de
  0,75 mês. Sem pauta em 2 meses (Câmara ou Senado) o projeto é arquivado.
- Bancadas: cinco por casa, peso igual, aprovar exige 3 de 5. Apoio em centésimos
  de ponto: afinidade com o setor + 100 se for a região-base − sensibilidade a
  gasto × investimento/15 + apoio público (+40, uma vez por votação). Cada voto
  soma um ruído sorteado de −50 a +50 (RNG com semente). A tendência exibida é
  favorável acima de +50, contrária até −50, indecisa no meio; por isso apoio
  público e pauta nunca garantem aprovação.
- Emenda: só o Senado, só na revisão. Qualquer mudança é material e devolve à
  Câmara (nova pauta, novo prazo). Máximo de 2 devoluções; depois o Senado só
  vota como está ou deixa arquivar.
- Rejeição encerra o projeto. Veto também (sem derrubada de veto por enquanto).
- Cargos de casa virtuais não pautam; não ocorre com 4 jogadores, pois todos os
  cargos institucionais são humanos. Agentes virtuais ficam para depois.

### Complementos após o Marco 3

- Sem caixa no fechamento do mês, o motor suspende primeiro os programas
  concluídos com manutenção, do mais recente ao mais antigo, só até cobrir a
  despesa (`project.suspended`, com queda de 2 pontos de serviços na região).
  Programa suspenso não volta sozinho. Sobrou déficit: `budget.shortfall`.
- Cada gabinete aguarda no máximo 5 cartas. Cartas não críticas excedentes ficam
  em fila (`QUEUED`), sem aviso ao jogador, e entram, com prazo novo, quando abre
  vaga (resposta, expiração ou anulação). Cartas de crise nunca entram em fila.
- Chat: evento `chat.send` (1 a 280 caracteres, texto limpo no servidor, escapado
  ao exibir). Mensagens saem por `chat.message`; `chat.history` leva as últimas 50
  a quem entra. Fica em memória, fora do estado de jogo, e funciona com o jogo
  pausado. Não gera aprovação nem efeito mecânico.

### Suposições do Marco 4

- Indicadores nacionais: atividade econômica, emprego, pressão do custo de vida
  (menor é melhor) e estabilidade institucional (70, parada até o Marco 5).
  Serviços públicos continuam por região.
- Quatro perfis (trabalho e renda, negócios, serviços, integridade) com pesos por
  região que somam 1. Nota do perfil: trabalho = (emprego + 100 − custo de vida)/2;
  negócios = atividade; serviços = 70% região + 30% média nacional; integridade = estabilidade.
- Avaliação de um personagem numa região = 55% condições + 25% confiança + 20% resultados
  atribuídos (nota 50 + 2 por ponto atribuído, entre 0 e 100). Aprovação nova = 0,8 × anterior
  + 0,2 × avaliação, uma vez por mês. Resultados atribuídos perdem 10% ao mês.
- Crédito de uma lei: autor 35%, executor (Presidência na sanção) 35%, apoiadores 30%
  (presidências de casa que declararam apoio). Obra de gabinete: 100% do executor.
  Suspensão por falta de caixa atribui a perda ao executor.
- Efeito por setor, na conclusão do programa e por 5 créditos: Saúde só serviços;
  Educação 60% dos serviços e +1 emprego; Infraestrutura 50% dos serviços, +2 atividade
  e +1 pressão do custo de vida. Por isso agrada negócios e pesa para trabalho e renda.
- Comunicados: explicar ou prometer, sobre leis ou obras públicas em que o autor teve papel.
  30 s reais entre comunicados e 3 por mês de jogo. Explicar rende +2 de confiança, metade
  a cada repetição do mesmo fato, e nada se o resultado foi ruim.
- Promessas: até 3 em aberto, uma por fato, prazo de 3, 6 ou 12 meses. Cumprida +6 de
  confiança; descumprida (prazo, cancelamento, suspensão, veto, rejeição ou arquivamento) −10.
- Reações: notícia de pesquisa quando a aprovação geral varia 3 pontos ou mais desde a
  última reação, citando o último fato com crédito e o perfil mais forte da região.
  Textos por perfil, sem atribuir comportamento a uma região.
- Escândalos e acordos entram nos próximos marcos; confiança só muda por promessas e comunicados.

### Suposições do Marco 5

- Propostas clandestinas vêm de fontes virtuais (empresa, lobista), nunca de outro jogador:
  evita provocação entre participantes. Chegam em cartas privadas do tipo SCHEME, a partir do
  mês 3 e a cada 5 meses, para um único humano elegível sorteado (RNG persistido). Nada obriga
  ninguém a aceitar; a oferta expira como recusada.
- Aceitar: recursos pessoais e influência no ato, esquema privado com evidência oculta (força
  inicial 45). Denunciar: +3 de confiança, +2 de influência, aviso público anônimo. A conduta
  pedida é só descrição; não manipula leis nem o tesouro.
- Descoberta: uma vez por esquema por mês, sorteio persistido. Risco 5%, +15 pontos com
  investigação ativa sobre o personagem, +5 por outro esquema não resolvido, teto de 80%.
  Esquema oculto não é sorteado enquanto o personagem tem caso em andamento.
- Etapas: oculto, suspeita (público, −3 de confiança), investigação, evidência, decisão,
  consequência. A suspeita vira investigação de ofício em 1 mês se o STF não agir.
  Em investigação, cada sorteio bem-sucedido anexa uma evidência (+20 de força).
- Colegiado: cinco votos. Quatro membros virtuais condenam se a força da evidência alcança
  40, 55, 70 e 85; o quinto é o voto da presidência do STF (jogador), que só escolhe entre
  condenar e absolver, ou não vota. Condenar exige 3 de 5. O jogador do STF fica impedido nos
  casos do próprio cargo. Decisão em 3 meses após a abertura.
- Condenado: −15 confiança, −15 influência, multa de 50% dos recursos pessoais, restrição de
  candidatura por 12 meses (usada no Marco 6), −2 de estabilidade. Absolvido: +3 de confiança.
  O jogador continua no cargo e agindo; não há expulsão.
- Contestações constitucionais e fundamentação pública ficam para depois.

### Suposições do Marco 6

- Calendário por mandato de 48 meses: candidaturas abrem no início do mês 42 e fecham no fim
  do 43; campanha nos meses 44 a 48 com pesquisas ao fim de 44, 45, 46 e 47; apuração no
  instante 48, depois dos eventos mensais. O governo segue funcionando em todas as fases.
- O mandato seguinte começa na apuração e o jogo continua (economia, população, fiscalização,
  propostas reservadas e a próxima eleição são reagendadas). Encerrar ou continuar por
  votação da sala fica para o Marco 7.
- Cada humano escolhe um cargo (todos são disputáveis) e pode trocar até o fechamento. Quem
  não escolhe tenta continuar no cargo atual. Todo cargo recebe um candidato virtual, para o
  humano poder perder. Quem tem candidatura restrita não concorre e entra na redistribuição
  sem o seu cargo atual.
- Nota do candidato por região: 40% aprovação, 25% confiança, 25% entregas e promessas
  (50 + 1,5 por ponto atribuído acumulado + 4 por promessa cumprida − 6 por descumprida), 10%
  campanha. Virtual: aprovação 50 ± 10 por região (sorteio persistido), confiança 50,
  entregas 50, campanha 20. Os votos viram probabilidade por softmax (temperatura 6) e 200
  eleitores virtuais por região votam com RNG persistido. Empate: confiança, entregas, sorteio.
- Campanha: 3 recursos legais no início, +1 por pesquisa mensal. Ato regional custa 1 e dá +12
  de campanha na região; mídia nacional custa 2 e dá +5 em todas. Recursos clandestinos não
  entram. Pesquisas somam ruído de até ±4 pontos às chances e não usam dado privado.
- Redistribuição: vencedores humanos ficam no cargo disputado; os demais humanos entram num
  matching bipartido entre os cargos que ficaram com candidatos virtuais, sem o cargo disputado.
  Enumeram-se todas as atribuições completas e uma é sorteada com a semente. Se não houver
  nenhuma válida, a exclusão é relaxada (e o evento diz isso), em vez de criar uma função de
  oposição.
- Obras, leis e investigações são do país: obras ativas passam ao novo ocupante do cargo
  (que recebe o crédito na conclusão), e a posição de trabalho continua com o cargo. Cartas
  pendentes passam ao novo ocupante humano com o mesmo prazo; sem humano, são encerradas.
- Histórico, confiança, recursos e restrições do personagem atravessam a sucessão.

### Suposições do Marco 7

- Baralho de 30 cartas (02-SISTEMAS, seção 16): 8 projetos, 6 crises, 5 investimentos,
  4 articulações, 3 fiscalizações, 2 esquemas, 2 comunicações. Os dados ficam em
  `packages/content`, validados ao carregar. As cartas mostram as consequências em português,
  geradas dos efeitos estruturados.
- Novos efeitos estruturados: indicador nacional, confiança, influência e acordo. Opções podem
  custar influência (privada). Texto livre nunca cria efeito.
- Distribuição mensal: cada humano tem 65% de chance de receber uma carta recorrente do cargo
  (projetos, investimentos, articulações, fiscalizações, comunicações), até 3 pendentes, sem
  repetir a mesma em 12 meses. Crise e esquema têm cadeias próprias. O RNG é persistido.
- Crises recorrentes a cada 5 meses a partir do mês 6, no máximo uma grave a cada 180 s reais e
  nunca duas iguais abertas. Danos nacionais são devolvidos quando a crise termina, por
  resposta ou por fim natural, uma única vez.
- Acordos: bônus (ou perda, na ruptura) de apoio das bancadas aos projetos protocolados pelo
  personagem, com validade. É o "acordo de bancada" de 02-SISTEMAS, seção 6.
- Objetivos pessoais: serviços (média 65), infraestrutura (2 programas concluídos), eleição,
  influência (60, secreto), recursos clandestinos (8 créditos, secreto). Todos viáveis em mais
  de um cargo.
- Pontuação: 40% contribuição (entregas e promessas), 25% confiança, 20% objetivo, 15%
  trajetória eleitoral. O resumo de mandato é parcial, sem o objetivo, e o secreto só se revela
  no fim da partida.
- Fim de mandato: resumo público e votação da sala. O jogo segue durante a votação. Maioria
  estrita por encerrar encerra na hora; maioria por continuar continua na hora; sem maioria, a
  partida continua em 2 meses.
- Colapso: estabilidade ou média de serviços abaixo de 10 por 3 meses seguidos encerra a
  partida, com avisos nos dois primeiros meses. O veredito é "colapso", sem vitória plena.
- Interface: mapa SVG esquemático (não geográfico), indicadores com palavra e seta de tendência,
  agenda por prazo, alertas moderados e dicas contextuais dispensáveis.
- Fica fora: agentes virtuais assumindo cargo após 60 s de desconexão e Postgres (Marco 8).

### Suposições do Marco 8

- Agentes virtuais: depois de 60 s reais de ausência com o relógio andando (pausa não conta),
  um agente age pelo mesmo pipeline de comandos, com o jogador como autor. Decide cartas perto
  do vencimento (crise, na hora), mantém reserva de 20 créditos e 10 de influência, só escolhe
  o que não piora nada, recusa ofertas reservadas, pauta e sanciona perto do prazo e vota por
  continuar. Nunca propõe lei, promete, se candidata nem faz campanha. Na reconexão o jogador
  retoma o cargo e lê o que o agente fez.
- Persistência: PostgreSQL com snapshot em JSONB sem histórico, log de eventos e recibos só de
  inserção, tudo numa transação por gravação. Ficha de exclusividade por sala (fencing): quem
  perde a ficha para de simular. Snapshot e log que não batem recusam a subida.
- Falha de gravação: o comando não é confirmado e volta ao estado anterior (recibo incluído),
  então o reenvio com o mesmo id vale uma vez. Durante o tempo, o relógio segue em memória e
  grava de novo no próximo passo.
- Reinício: volta pausado, sem simular o período offline. Desligamento limpo grava até o último
  instante.
- Operação: `DATABASE_URL` (sem ela, memória, e tudo se perde ao reiniciar), `LOG_LEVEL`,
  `METRICS_TOKEN` (protege /metrics), `CORS_ORIGIN`. `GET /health` e `GET /metrics` só trazem
  contagens e tempos. Logs são linhas JSON só com identificadores (a sala aparece por um hash
  curto, nunca pelo código). `npm run backup -- arquivo.json` e `npm run restore -- arquivo.json`
  exportam e restauram em banco vazio; o arquivo contém segredos. Para backup físico, use
  `pg_dump` também.
- Salas: lobby sem ninguém por 2 h e partida encerrada por 24 h são removidas.
- Não coberto: instâncias múltiplas com roteamento por sala (só a ficha de exclusividade existe)
  e teste contra um PostgreSQL real (os testes usam pg-mem).

## 6. Exemplo de carta

```json
{
  "id": "project_regional_hospital_v1",
  "version": 1,
  "category": "PROJECT",
  "title": "Hospital regional",
  "eligibleOffices": ["PUBLIC_SERVICES"],
  "expiresAfterMonths": 3,
  "options": [
    {
      "id": "build",
      "label": "Iniciar construção",
      "publicCost": 12,
      "durationMonths": 8,
      "requiresWorkSlot": true,
      "conditions": [
        { "type": "TREASURY_AVAILABLE", "minimum": 12 }
      ],
      "effects": [
        {
          "type": "REGIONAL_SERVICES",
          "timing": "ON_COMPLETION",
          "operation": "ADD",
          "value": 8
        }
      ],
      "monthlyMaintenanceAfterCompletion": 0.3
    },
    {
      "id": "decline",
      "label": "Não executar",
      "publicCost": 0,
      "effects": []
    }
  ],
  "onExpire": {
    "type": "DISMISS"
  }
}
```

Definição completa fica no servidor.
O cliente recebe apenas a projeção necessária para mostrar a carta.

## 7. Sockets

Cliente para servidor:
- room.join.
- game.command.
- game.resync.
- chat.send.

Servidor para cliente:
- room.snapshot.
- game.snapshot.
- game.update.
- game.command_result.
- game.clock.
- notification.created.
- chat.message.
- connection.status.

Snapshot autorizado:
- Estado público.
- Estado privado do participante.
- Sequência mais recente.
- Versão.
- Tempo oficial.
- Estado de pausa.

game.update deve permitir deduplicação por sequência.

## 8. Erros

Códigos iniciais:
- UNAUTHENTICATED.
- FORBIDDEN.
- INVALID_PAYLOAD.
- MATCH_PAUSED.
- DEADLINE_EXPIRED.
- INSUFFICIENT_FUNDS.
- NO_WORK_SLOT.
- INVALID_TRANSITION.
- ALREADY_PROCESSED.
- COMMAND_ID_CONFLICT.
- RATE_LIMITED.
- MATCH_NOT_ACTIVE.

Mensagem visível deve explicar a condição em português.

## 9. Versionamento

Cada partida fixa:
- Versão das regras.
- Versão das cartas.
- Configuração.
- Semente.

Atualizar o aplicativo não deve alterar silenciosamente uma partida salva.
Migrações precisam ser explícitas.

## 10. Invariantes

- Um personagem ocupa no máximo um cargo.
- Cada cargo tem exatamente um ocupante humano ou virtual.
- Nenhum recurso é gasto duas vezes.
- Não existe voto aceito após encerramento.
- Todo benefício tem fonte identificável.
- Informação secreta não participa de projeção pública.
- Cada evento tem sequência única.
- Nenhum jogador fica sem função após a eleição.
- Propostas e obras sobrevivem à mudança de mandato.
## Bots no lobby

- `room.addBot` (sem payload) e `room.removeBot { participantId }`: só o anfitrião, só em `LOBBY`. O bot ocupa uma vaga (conta para o mínimo e o máximo), recebe nome "Nome (bot)" e um hash de token de segredo descartado (ninguém entra pela vaga).
- `RoomView.participants[].bot` indica a vaga de bot. `participants.is_bot` no PostgreSQL (coluna acrescentada com `alter table ... add column if not exists`).
- Ao iniciar, `startMatch({ botIds })` põe esses participantes em `agents` e `bots` desde o tempo zero e emite `agent.took_over` público com `bot: true`. Bot nunca devolve o cargo e não conta na maioria da votação de continuidade.
- Bot legisla (o agente de jogador ausente não): protocola um projeto a cada `AGENTS.botProposeEveryMonths` (4) meses, escalonado entre os bots, com no máximo um aberto por bot e nunca do STF. Escolhe a região de pior serviço público (empate desfeito em rodízio por bot), setor em rodízio por bot e por rodada, sem repetir setor e região de um projeto aberto, 10 ou 5 créditos sem deixar o tesouro abaixo da reserva do agente, 6 meses. Bot que preside Câmara ou Senado pauta o primeiro projeto da fila na hora (o agente de ausente só pauta perto do arquivamento).

## Relatório de playtest

- Todo comando aceito gera, antes dos eventos da ação, um evento `command.accepted` com visibilidade `SERVER_ONLY` (`actorParticipantId`, `commandType`, `byAgent`). Nunca chega aos clientes; serve para medir ritmo e atividade.
- `npm run report` lista as salas; `npm run report -- <CÓDIGO>` mostra o relatório da partida (`--json` para dados, `--file backup.json` para ler um backup em vez do banco). No servidor: `set -a; . /etc/republica.env; set +a; npm run report -- <CÓDIGO>`.
- Mede por jogador: ações próprias e do agente, maior tempo parado (meses de jogo), fração de meses com ação, cartas respondidas/expiradas, recusas por regra (recibos), assunções por ausência e aprovação (início, fim, mínimo, máximo). Na partida: movimentação de leis, crises, obras, cartas/crises novas por mês, pausas, continuidade e indicadores.
- Recusas por formato inválido antes do handler não geram recibo e não entram na conta. Partidas anteriores a esta versão não têm `command.accepted`: o relatório avisa.

## Partidos, impostos e governadores

- Cargos: `OFFICES` ganhou `GOVERNOR_NORTE`, `GOVERNOR_NORDESTE`, `GOVERNOR_CENTRO_OESTE`, `GOVERNOR_SUDESTE`, `GOVERNOR_SUL`. `PLAYABLE_OFFICES` = institucionais + governadores (os únicos sorteados para jogadores e disputados na eleição). Ministérios (`MINISTRY_OFFICES`) ficam sempre virtuais e não aceitam candidatura.
- Lobby (Socket.IO, só em `LOBBY`): `party.create { sigla, opposition }` (cria e entra), `party.join { partyId }`, `party.leave`. Sigla normalizada em maiúsculas, 2 a 6 letras/números, única na sala, partidos reais recusados (`REAL_PARTY_SIGLAS`). Partido sem membros some. `RoomView.parties` e `participants[].partyId`. PostgreSQL: `rooms.parties jsonb`, `participants.party_id`.
- Início: `startMatch({ parties })` grava `world.parties` e `characters[].partyId`, e emite `parties.formed` (público). Bots sem partido entram num partido sorteado.
- Comandos: `tax.set { tax: INCOME | CONSUMPTION | CORPORATE, level: 0..3 }` (só Presidência), `governor.tax { level }` e `governor.invest { credits: 1..5 }` (só o Governador da região). Eventos públicos: `tax.changed`, `regional_tax.changed`, `regional.invested`, `regions.monthly` (receita e caixa de cada região, no fechamento do mês). `economy.monthly` ganhou `taxRevenue`.
- Estado: `world.taxes { levels, changedAtMs }` e `world.regionalTaxes[região] { level, treasury, changedAtMs }`. Ausentes em partidas antigas: valem os níveis neutros e caixa zero.
- Cartas: quem recebia carta de Serviços Públicos agora inclui os governadores, sempre na própria região; carta de crise só vai ao governador da região atingida.
- Bots: Presidência sobe o imposto de renda com o tesouro abaixo de 15 e volta ao moderado acima de 60; Governador investe o caixa assim que junta 2 créditos. O agente de jogador ausente não mexe em impostos.

## Ministérios

- `MINISTRIES` = FAZENDA, SAUDE, EDUCACAO, INFRAESTRUTURA, JUSTICA, CASA_CIVIL (`@republica/contracts`). Os cargos `ECONOMY` e `PUBLIC_SERVICES` continuam no código como assentos de agente (cartas) e somem da lista do Governo na interface.
- Comandos: `minister.nominate { ministry, name }` (membro de partido; nome de 3 a 30 caracteres, só exibição), `minister.appoint { ministry, nominationId | "TECH" }` e `minister.dismiss { ministry }` (só Presidência). Eventos públicos: `minister.nominated`, `minister.appointed`, `minister.dismissed`.
- Estado: `world.cabinet { ministers, nominations, changedAtMs, counter }`; ausente em partidas antigas (gabinete vazio).
- Oposição de fato (`effectiveOpposition`): partido de oposição com ministro conta como governista em todos os efeitos de partido.
- Bots: membro de partido indica um nome para o primeiro ministério vago sem indicação do partido; Presidência bot espera o primeiro mês, nomeia no máximo um por mês, prefere indicação da base, e só nomeia técnico com folga de influência.
- Simulador cria dois partidos de bots (base e oposição) para exercitar a coalizão.

## Questionário do teste

- As 6 perguntas de 05-PLANO ("Primeiro teste com amigos") ficam em `FEEDBACK_QUESTIONS` (`@republica/contracts`), com opções fechadas, mais um comentário opcional de até 500 caracteres.
- Não é estado de jogo: `feedback.submit { answers, comment }` e `feedback.get` (Socket.IO, fora de `game.command`). Uma resposta por participante e partida; reenviar substitui. Bots e quem não está na sala não respondem; só com partida iniciada.
- Guardado em `feedback` (PostgreSQL), com sala, partida, nome, cargo e mês de jogo na hora da resposta. Não é apagado quando a sala é removida da memória, e entra no backup.
- Interface: recolhido no fim da tela de jogo durante a partida e aberto no resumo final.
- `npm run report -- <CÓDIGO>` mostra o questionário junto do relatório (ou só ele, se a sala já foi removida); `npm run report -- --feedback` lista todas as salas.

## Simulador de balanceamento

- `npm run simulate -- [--runs 20] [--players 6] [--months 52] [--seed 1] [--json]` joga partidas inteiras só com bots, em memória (nada é salvo), e mostra média, mínimo e máximo de: tesouro (mínimo, fim, meses abaixo de 10), leis por desfecho, obras, crises, disputas eleitorais vencidas por jogador, influência, serviços, indicadores, objetivos cumpridos por tipo e veredito.
- Bots jogam no modo simples (sem apoio, emenda, promessa, campanha ou esquema): os números são um piso de atividade, não o jogo de pessoas. Serve para comparar antes e depois de mexer em `@republica/config`.
