# Design do jogo

## 1. Identidade

República é um jogo social de estratégia política.

A diversão deve surgir de escolhas difíceis, negociação, informação incompleta
e consequências que atravessam o mandato.

O jogador precisa entender o que pode fazer sem conhecer direito,
economia ou administração pública.

## 2. Personagem e cargo

Personagem e cargo são entidades separadas.

O personagem mantém:
- Nome e aparência.
- Histórico de cargos.
- Reputação pública.
- Aprovação regional.
- Alianças.
- Promessas.
- Participação em decisões.
- Objetivo pessoal.
- Recursos pessoais.
- Envolvimento secreto em esquemas.
- Investigações e consequências.

O cargo concede:
- Permissões.
- Capacidade de trabalho.
- Informações específicas.
- Responsabilidades.
- Ações exclusivas.

A troca de cargo não apaga o histórico do personagem.

## 3. Distribuição inicial

Existem seis cargos principais.

Para quatro jogadores, os quatro cargos institucionais recebem humanos e os
ministérios recebem agentes virtuais.

Para cinco ou seis jogadores, os ministérios também recebem humanos.

A distribuição inicial é sorteada pelo servidor, usando a semente da partida.

O presidente escolhe prioridades e nomeia os ministros virtuais.
Jogadores ministros já sorteados não podem ser removidos unilateralmente.

Essa restrição preserva a participação de todos. Um sistema posterior pode
permitir exoneração com transferência imediata para outra função jogável.

## 4. Papéis

| Cargo | Ações principais | Limites |
|---|---|---|
| Presidente | Propor programas, negociar orçamento, sancionar ou vetar projetos | Não aprova leis sozinho |
| Câmara | Administrar pauta, negociar bancadas, abrir votação | Não escolhe o resultado das bancadas |
| Senado | Revisar projetos, propor emenda, abrir votação | Alteração material retorna à Câmara |
| STF | Analisar contestações e apresentar voto fundamentado | Decide dentro de um colegiado virtual |
| Economia | Propor alocações, avaliar investimentos, administrar programas econômicos | Não cria recursos públicos |
| Serviços Públicos | Executar projetos sociais e de infraestrutura, responder a crises | Depende de orçamento e capacidade |

Cada cargo tem duas posições de trabalho para processos longos.
Comunicação e votos simples não ocupam essas posições.

Os cargos precisam receber tarefas próprias. Não depender exclusivamente
da iniciativa de outro humano para oferecer algo ao jogador.

## 5. Tempo contínuo

Todos podem agir a qualquer momento, respeitando permissões e recursos.

Não existem:
- Ordem de jogadores.
- Botão de encerrar turno.
- Fase em que somente uma pessoa pode agir.
- Rodadas que bloqueiam o restante da partida.

Existem:
- Prazos individuais.
- Processos em execução.
- Datas eleitorais.
- Atualizações automáticas da simulação.
- Eventos programados.

Atualizações mensais são cálculos internos. Elas não interrompem o jogo.

## 6. Ações

### Imediatas

Exemplos:
- Registrar um voto.
- Declarar apoio.
- Publicar um comunicado.
- Recusar uma proposta.

### Com prazo de resposta

Exemplos:
- Oferta de investimento.
- Votação legislativa.
- Proposta privada.
- Pedido de manifestação.

### Com execução

Exemplos:
- Construção de hospital.
- Programa industrial.
- Investigação.
- Campanha de vacinação.

Toda ação importante deve informar:
- Custo.
- Prazo.
- Responsável.
- Benefício esperado.
- Risco conhecido.
- Dependências.
- Consequência de não responder.

Efeitos secretos não devem ser revelados na interface pública.

## 7. Capacidade e ritmo

O jogo não deve premiar repetição de cliques.

Limites:
- Duas posições de trabalho por cargo.
- Orçamento disponível.
- Custos políticos.
- Prazos de tramitação.
- Limites de comunicação.
- Restrições de competência.

Proposta inicial de comunicação:
- Um comunicado com efeito político a cada 30 segundos de tempo ativo.
- Até três comunicados por mês do jogo.
- Repetir mensagem sem fatos novos tem retorno reduzido.

Chat entre jogadores não gera aprovação automaticamente.

## 8. Cartas

Cada carta contém:
- Título.
- Situação.
- Destinatário.
- Opções.
- Custos.
- Prazo.
- Efeitos públicos.
- Efeitos privados, quando houver.

Cartas não são consumidas em uma rodada. São oportunidades disponíveis
até uma resposta, expiração ou mudança das condições.

Tipos:
- Projeto.
- Crise.
- Investimento.
- Articulação.
- Comunicação.
- Fiscalização.
- Esquema.

Máximo inicial de cinco cartas aguardando decisão por gabinete.
Se o limite for alcançado, novas cartas não críticas ficam em fila.

No máximo uma nova crise nacional grave a cada três minutos reais.
Esse limite é ajustável após testes.

## 9. Interface

### Barra global

Sempre visível:
- Data.
- Velocidade.
- Cargo.
- Orçamento.
- Aprovação pessoal.
- Alertas.
- Tempo até a eleição.
- Estado de conexão.

### Brasil

- Mapa SVG.
- Cinco regiões selecionáveis.
- Emprego, serviços e satisfação por região.
- Projetos e crises em andamento.

### Gabinete

- Cartas privadas.
- Ações do cargo.
- Processos ativos.
- Objetivos.
- Agenda.
- Recursos pessoais e públicos claramente separados.

### Congresso

- Projetos.
- Texto estruturado e emendas.
- Prazos.
- Votos.
- Tendência das bancadas.
- Histórico de autoria e apoio.

### Instituições

- Contestações.
- Investigações.
- Evidências públicas.
- Decisões e fundamentações.

### Redes sociais

- Notícias.
- Reações da população.
- Comunicados dos jogadores.
- Tendências.
- Histórico filtrável.

### Eleições

- Candidaturas.
- Pesquisas.
- Promessas.
- Apoio regional.
- Resultado e explicação.

## 10. Informação

Pública:
- Leis.
- Indicadores.
- Votos.
- Obras anunciadas.
- Resultados de investigações divulgados.

Privada:
- Cartas do gabinete.
- Objetivos secretos.
- Propostas clandestinas.
- Evidências ainda restritas.

Toda informação exibida precisa respeitar essa classificação no servidor.

## 11. Participação e ausência

Se um jogador não responder:
- Voto expira como abstenção.
- Oferta comercial expira sem acordo.
- Proposta clandestina expira como recusada.
- Projeto ativo continua conforme regras de execução.

Desconexão:
- Primeiros 60 segundos reais: manter processos e aplicar regras de expiração.
- Após 60 segundos: agente virtual assume temporariamente.
- Reconexão: devolver controle ao jogador.
- Ações já concluídas pelo agente virtual permanecem.

## 12. Pausa

Pausa coletiva por maioria estrita dos humanos conectados.
Sem humanos conectados, pausar automaticamente.

Durante a pausa:
- Relógio congelado.
- Prazos congelados.
- Simulação congelada.
- Chat e reconexão permitidos.
- Ações que mudam o jogo bloqueadas.

## 13. Final da sessão

Ao fim do mandato:
- Apurar eleições.
- Mostrar resultados nacionais.
- Mostrar histórico e pontuação de cada personagem.
- Permitir encerrar ou continuar por votação da sala.

Continuar preserva leis, projetos, dívidas, investigações e reputações.