# República

## Visão geral

República é um jogo de tabuleiro político digital, multiplayer e em tempo real, inspirado na administração de um Brasil fictício.

Cada jogador controla um personagem que ocupa cargos públicos, negocia com outros jogadores, toma decisões e enfrenta as consequências políticas, econômicas e sociais de suas ações.

Todos jogam simultaneamente. O calendário avança continuamente e um mandato dura quatro anos dentro do jogo.

O projeto adapta instituições para criar uma experiência acessível. As regras não pretendem reproduzir integralmente o funcionamento jurídico ou político do Brasil.

## Experiência central

O país precisa funcionar, mas os jogadores possuem ambições diferentes.

Uma pessoa tenta entregar um bom governo. Outra quer vencer a próxima eleição. Outra pode aceitar vantagens clandestinas e tentar esconder seu envolvimento.

As decisões deixam um histórico que acompanha o personagem mesmo depois de uma mudança de cargo.

## Pilares

1. Ações simultâneas e tempo contínuo.
2. Negociação entre amigos.
3. Cartas com escolhas e consequências.
4. Cargos com poderes diferentes e participação relevante.
5. População virtual que reage aos acontecimentos.
6. Eleições que permitem alternância de poder.
7. Interface simples, semelhante a um tabuleiro digital.
8. Resultados determinados pelo servidor.

## Formato inicial

- Plataforma: navegador.
- Jogadores humanos: 4 a 6.
- Cargos ausentes: controlados pelo sistema.
- Mapa: Brasil, com simulação agrupada em cinco regiões.
- Tempo padrão: 120 segundos reais por mês do jogo.
- Mandato: 48 meses, equivalente a 96 minutos reais de tempo ativo.
- Modo inicial: um mandato, eleição e tela de resultados.
- Continuação: novo mandato com o mesmo país e os mesmos personagens.

O tempo de lobby e as pausas coletivas não contam na duração do mandato.

## Cargos iniciais

- Presidente da República.
- Presidente da Câmara.
- Presidente do Senado.
- Presidente do STF.
- Ministro da Economia.
- Ministro de Serviços Públicos.

As duas pastas ministeriais são uma simplificação de várias áreas de governo.

## O que o jogador faz

- Administra sua capacidade de trabalho.
- Responde a cartas e propostas.
- Negocia apoio.
- Participa de projetos de lei.
- Direciona investimentos.
- Enfrenta crises.
- Publica comunicados.
- Acompanha notícias e críticas.
- Decide como responder a propostas de corrupção.
- Constrói sua candidatura ou sua influência.

## Documentação

| Arquivo | Conteúdo |
|---|---|
| README.md | Visão geral e índice. |
| 01-GAME-DESIGN.md | Experiência, cargos, ações e interface. |
| 02-SISTEMAS-E-BALANCEAMENTO.md | Economia, leis, população, eleições e corrupção. |
| 03-ARQUITETURA-TECNICA.md | Aplicações, motor, relógio e multiplayer. |
| 04-DADOS-E-CONTRATOS.md | Entidades, comandos, eventos e persistência. |
| 05-PLANO-DE-IMPLEMENTACAO.md | Etapas e critérios de aceitação. |
| AGENTS.md | Instruções para agentes de programação. |

## Stack definida

- React e TypeScript no frontend.
- Vite para desenvolvimento e build do frontend.
- CSS para a interface.
- SVG para o mapa.
- Node.js e TypeScript no backend.
- Socket.IO para comunicação em tempo real.
- PostgreSQL para persistência.
- Monorepo com tipos e regras compartilhados.

Versões devem ser verificadas e fixadas no início da implementação.

## Fora da primeira versão

- Simulação econômica realista.
- Reprodução integral da Constituição.
- 27 simulações estaduais independentes.
- Partidos ou políticos reais.
- Chat de voz integrado.
- Mundo público persistente.
- Mercado de itens ou monetização.
- IA generativa decidindo resultados.
- Editor livre de leis.
- Impeachment completo e eleições extraordinárias.

## Primeiro objetivo

Entregar uma partida em que quatro pessoas consigam entrar na mesma sala,
receber cargos, agir simultaneamente, aprovar uma medida, enfrentar uma crise
e chegar a uma eleição calculada pela população virtual.