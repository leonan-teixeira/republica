# Arquitetura técnica

## 1. Princípios

- Servidor autoritativo.
- Cliente solicita ações e apresenta resultados.
- Motor independente da interface.
- Informação privada filtrada no servidor.
- Regras determinísticas com aleatoriedade controlada.
- Persistência antes de confirmar ações.
- Uma única autoridade de execução por sala.

## 2. Organização

```text
apps/
  web/
  server/
packages/
  engine/
  contracts/
  content/
  config/
docs/
```

Responsabilidades:
- web: React, navegação, mapa e apresentação.
- server: autenticação, HTTP, sockets, salas e persistência.
- engine: regras, comandos, eventos e transições.
- contracts: tipos e schemas de entrada e saída.
- content: cartas, textos e perfis virtuais.
- config: parâmetros versionados da partida.

Não compartilhar módulos de servidor contendo segredos com o frontend.

## 3. Relógio

Unidade oficial:
- gameTimeMs: milissegundos simulados desde o início.
- Um mês do jogo: 30 dias simulados.
- Um ano: 12 meses.
- Um mandato: 48 meses.

Calendário abstrato, sem meses de duração variável.

Velocidade padrão:
- 120 segundos reais = 1 mês simulado.

Relação:
gameDelta = realDelta * speedMultiplier

Usar relógio monotônico durante a execução.
Não confiar no relógio do navegador.

Persistir:
- Tempo acumulado.
- Estado de pausa.
- Velocidade.
- Checkpoint.
- Versão do estado.

O frontend recebe âncoras de sincronização e interpola o relógio visualmente.
Essa interpolação não autoriza ações nem encerra prazos.

## 4. Scheduler

Cada processo futuro tem:
- id.
- dueAtGameTime.
- priority.
- insertionSequence.
- type.
- payload.
- status.

Ordenação:
1. Data.
2. Prioridade.
3. Sequência persistida.

Não criar um setTimeout independente por carta.

Usar fila de eventos vencidos, processada pelo loop da sala.
Um intervalo curto pode acordar o loop, mas não define o tempo oficial.

Atualizações mensais são eventos do scheduler.
Todos continuam podendo enviar ações.

## 5. Concorrência

Uma fila serial por sala recebe:
- Comandos humanos.
- Comandos de agentes virtuais.
- Eventos temporais.
- Mudanças de conexão.

Antes de validar um comando:
1. Atualizar o tempo oficial.
2. Processar eventos já vencidos.
3. Verificar permissões e condições.
4. Aplicar o comando.

Um voto recebido no prazo exato de encerramento é rejeitado:
considerar válido apenas quando gameTime < deadline.

Conflitos por recurso são resolvidos na ordem de processamento do servidor.

## 6. Pipeline de comando

1. Autenticar conexão.
2. Resolver usuário e personagem no servidor.
3. Validar schema.
4. Verificar commandId.
5. Conferir permissão, prazo, recursos e estado.
6. Gerar eventos usando o motor.
7. Persistir eventos, estado e recibo em transação.
8. Confirmar ao cliente.
9. Distribuir projeções autorizadas.

Nunca confiar em:
- Cargo enviado pelo cliente.
- Custo calculado pelo cliente.
- Resultado de sorteio enviado pelo cliente.
- Aprovação calculada pelo cliente.
- Identificador de outro jogador como prova de autorização.

## 7. Idempotência

Cada comando possui commandId único.

Reenvio com o mesmo commandId e mesmo conteúdo retorna o recibo anterior.
Reenvio com o mesmo commandId e conteúdo diferente retorna erro.

Cada evento programado possui chave única de execução.
Reiniciar o servidor não pode duplicar gastos ou benefícios.

## 8. Sincronização

Canais:
- Público da sala.
- Privado do participante.
- Privado de instituição, somente quando necessário.

Ao conectar:
- Autenticar.
- Recuperar associação à sala.
- Enviar snapshot autorizado.
- Informar versão e tempo oficial.

Durante a partida:
- Enviar atualizações com sequência crescente.
- Detectar lacunas.
- Solicitar novo snapshot quando necessário.

Não enviar o estado completo e esconder campos via CSS.

## 9. Persistência

Estratégia inicial:
- Estado canônico em snapshot JSONB.
- Log de eventos append-only.
- Recibos de comando.
- Scheduler persistido.
- Projeções públicas e privadas geradas no servidor.

Snapshot, eventos e scheduler devem representar a mesma versão.
Atualizar na mesma transação.

Histórico é imutável. Correções geram novos eventos.

## 10. Recuperação

Em falha do servidor:
- Não simular automaticamente o período em que ficou indisponível.
- Recuperar último estado confirmado.
- Retomar pausado.
- Invalidar conexões antigas.
- Reconectar jogadores.
- Retomar o relógio por decisão coletiva.

Em sessão sem humanos conectados:
- Pausar automaticamente.
- Persistir checkpoint.

Evitar conceder influência ou resultados em função de tempo offline real.

## 11. Agentes virtuais

Usar regras simples e explicáveis:
- Selecionar tarefas compatíveis com cargo.
- Priorizar prazos.
- Respeitar orçamento.
- Seguir perfil de preferência.
- Não consultar segredos de outros personagens.

Agentes usam o mesmo pipeline de comandos dos humanos.

## 12. Segurança

- Validar todos os payloads.
- Limitar frequência de comandos e mensagens.
- Escapar conteúdo de chat e nomes.
- Autorizar acesso a cada sala e recurso.
- Usar token de reconexão com validade.
- Não expor semente completa durante a partida.
- Não registrar cartas privadas em logs públicos.
- Não permitir controle de pausa ou velocidade sem regra coletiva.

No MVP, velocidade é fixada antes do início.
Alterações durante o jogo ficam fora do escopo.

## 13. Hospedagem

Começar com:
- Uma aplicação frontend.
- Um processo Node.js de jogo.
- PostgreSQL.
- Proxy com suporte a WebSocket.
- TLS.
- Backups.

Não exigir Redis ou múltiplos processos no primeiro protótipo.

Ao escalar:
- Garantir lease exclusivo por sala.
- Usar fencing token em gravações.
- Implementar roteamento para o processo responsável.
- Evitar duas simulações simultâneas da mesma sala.

## 14. Observabilidade

Registrar:
- Latência de comandos.
- Erros.
- Reconexões.
- Eventos atrasados.
- Tamanho das filas.
- Duração de persistência.
- Número de participantes e salas.

Logs operacionais devem usar identificadores e preservar segredos.

## 15. Validação

Testes prioritários:
- Mesma semente e mesmas ações produzem mesmo resultado.
- Nenhuma operação gasta saldo duas vezes.
- Prazos respeitam pausa.
- Voto fora do prazo é rejeitado.
- Informação privada não chega a terceiros.
- Reconexão não reaplica ações.
- Reinício não duplica eventos.
- Redistribuição de cargos mantém todos jogando.