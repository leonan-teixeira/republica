# Instruções para desenvolvimento de República

## Objetivo

Implementar um jogo de tabuleiro político digital multiplayer,
em tempo real, com ações simultâneas e mandatos de quatro anos.

Leia a documentação antes de alterar regras de domínio.

## Ordem de leitura

1. README.md.
2. 01-GAME-DESIGN.md.
3. 02-SISTEMAS-E-BALANCEAMENTO.md.
4. 03-ARQUITETURA-TECNICA.md.
5. 04-DADOS-E-CONTRATOS.md.
6. 05-PLANO-DE-IMPLEMENTACAO.md.

Os arquivos podem estar na raiz ou em docs/.
Preservar os links caso sejam movidos.

## Requisitos obrigatórios

- Todos os jogadores agem simultaneamente.
- Calendário compartilhado e contínuo.
- Não implementar turnos ou rodadas de ação.
- Atualizações periódicas da simulação não bloqueiam jogadores.
- Servidor é a autoridade.
- Segredos são filtrados no servidor.
- Personagem e cargo são entidades distintas.
- Eleições acontecem a cada 48 meses.
- Derrotados continuam com outro papel.
- Resultados e sorteios precisam ser reproduzíveis.
- Toda ação relevante deixa histórico.

## Stack

- TypeScript.
- React com Vite.
- Node.js.
- Socket.IO.
- PostgreSQL.
- CSS.
- SVG para mapa.

Verificar compatibilidade e fixar versões no início.
Não adicionar outra linguagem sem necessidade concreta.

## Organização

- apps/web: interface.
- apps/server: infraestrutura e transporte.
- packages/engine: regras puras.
- packages/contracts: schemas e contratos.
- packages/content: cartas e templates.
- packages/config: parâmetros.
- docs: documentação.

## Implementação

- Começar pelo Marco 1.
- Entregar uma fatia funcional antes de expandir.
- Usar relógio injetável no motor.
- Usar gerador aleatório com semente e posição persistida.
- Não usar Date.now ou Math.random diretamente nas regras.
- Validar payloads em runtime.
- Não confiar em tipos TypeScript como validação de rede.
- Não confiar em valores calculados no cliente.
- Não permitir que texto livre altere o motor.
- Manter regras e números separados.
- Não substituir funcionalidades por botões sem efeito.
- Não apresentar dados fictícios como estado multiplayer real.

## Concorrência

- Fila serial por sala.
- Idempotência por commandId.
- Transação para estado, eventos e recibos.
- Eventos vencidos processados antes de ações fora do prazo.
- Nenhum gasto ou benefício pode ocorrer duas vezes.

## Interface

- Português brasileiro.
- Mostrar data, cargo, agenda e prazos.
- Explicar custos e impedimentos.
- Diferenciar informação pública e privada.
- Usar alertas moderados.
- Não expor detalhes técnicos ao jogador.
- Manter o mapa e os painéis legíveis.

## Conteúdo

- Ambientação fictícia inspirada no Brasil.
- Sem políticos ou partidos reais no MVP.
- Não reproduzir estereótipos regionais.
- Não definir uma política econômica como vencedora universal.
- Diferenciar suspeita, evidência e decisão.
- Não exigir que o jogador pratique corrupção.
- IA generativa não decide votos, custos, culpa ou resultados.

## Testes prioritários

- Relógio e pausa.
- Prazo de votação.
- Transições legislativas.
- Reserva e consumo de orçamento.
- Idempotência.
- Privacidade das projeções.
- Determinismo.
- Eleição.
- Matching de cargos.
- Reconexão.
- Recuperação após falha.

## Critério de conclusão

Uma funcionalidade precisa:
- Funcionar no servidor.
- Aparecer corretamente nos clientes autorizados.
- Persistir quando necessário.
- Tratar erros.
- Respeitar permissões.
- Ter validação adequada ao risco.

## Autonomia

Tomar decisões técnicas rotineiras sem interromper o trabalho.
Registrar suposições relevantes.
Não ampliar o escopo automaticamente.

Se houver conflito:
1. Preservar tempo contínuo e ações simultâneas.
2. Preservar participação de todos.
3. Preservar integridade e privacidade do estado.
4. Escolher a regra mais simples.
5. Atualizar a documentação junto da implementação.

## Primeiro trabalho

Implementar o Marco 1 e uma demonstração técnica do Marco 2:
quatro participantes, relógio compartilhado, carta de projeto,
reserva de orçamento, execução e consequência pública.

Não tentar construir todos os sistemas na primeira entrega.