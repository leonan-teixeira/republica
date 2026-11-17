# Sistemas e balanceamento

Todos os números deste documento são parâmetros fictícios de jogo.
Devem ficar em configuração versionada, separados das regras de programação.

## 1. Estado inicial

Indicadores entre 0 e 100:
- Atividade econômica: 50.
- Emprego: 50.
- Pressão do custo de vida: 50; menor é melhor.
- Serviços públicos: 50.
- Estabilidade institucional: 70.
- Confiança pública de cada personagem: 50.

Recursos:
- Tesouro inicial: 100 créditos públicos.
- Dívida inicial: 0.
- Influência inicial de cada personagem: 30 (ver seção 3.1).
- Recursos clandestinos iniciais: 0.

Créditos são unidades abstratas, sem equivalência com reais.

## 2. Regiões

- Norte.
- Nordeste.
- Centro-Oeste.
- Sudeste.
- Sul.

Cada região possui:
- Peso eleitoral.
- Emprego.
- Serviços públicos.
- Infraestrutura.
- Projetos.
- Crises.
- Composição de preferências.

No protótipo, usar peso eleitoral igual de 20% para cada região.
Isso é uma simplificação explícita, não um dado demográfico.

## 3. Economia

A cada mês do jogo:

receita = 5 + atividadeEconomica / 10
custoBase = 8
saldoMensal = receita - custoBase - manutencaoDosProgramas

Com atividade 50 o saldo é +2 por mês, como antes; cada +10 de atividade
vale +1 crédito por mês (ajuste pós-Marco 8: antes eram necessários +25).

Valores intermediários usam precisão decimal.
Arredondamento somente na apresentação ou conforme regra financeira central.

Projetos reservam seu custo integral ao iniciar.
Reservas reduzem o saldo disponível, mas não são uma segunda despesa.

Ao iniciar:
- Verificar saldo livre.
- Transferir custo para a reserva do projeto.

Durante a execução:
- Consumir a reserva conforme marcos definidos.

Ao cancelar:
- Devolver apenas reserva ainda não consumida.
- Aplicar multa prevista na carta.

Se não houver saldo para despesas recorrentes:
- Registrar insuficiência.
- Suspender primeiro os programas opcionais mais recentes.
- Aplicar consequências de serviço.
- Nunca permitir saldo negativo silencioso.

Dívida exige uma ação específica com limite e custo explícitos.
O MVP pode manter empréstimos desativados.

Ajuste de tesouro (pedido do playtest: o caixa vivia zerado): receita base
de 5 para 6 créditos (saldo mensal de +2 para +3 com atividade 50) e
tesouro inicial de 100 para 120. Com +4 ou +5 o simulador mostrava tudo
fácil (serviços 86 a 89). Para manter a dificuldade com o dinheiro a mais:
meta de serviços 85 (antes 75), meta de influência 78 (antes 70) e
candidato virtual com aprovação base 64 (antes 60). Resultado no
simulador: ~40% cumprem serviços, ~37% influência; jogadores vencem ~77%
das disputas.

## 3.1 Influência

Influência é capital político pessoal, de 0 a 100, visível só ao dono.
Gasta-se em acordos de bancada, negociações, entrevistas, encaminhamento
de denúncias e algumas respostas de crise (custos nas cartas).

Ganhos (ajuste pós-Marco 8):
- +1 a cada 2 meses por estar no cargo.
- +3 para o autor de projeto de lei sancionado.
- +2 para quem executa uma obra concluída.
- +2 para quem conclui a resposta que encerra uma crise (fim natural não rende).
- +5 por eleição vencida.
- +3 por denunciar uma proposta clandestina.
- +2 por aceitar uma proposta clandestina: sempre menos que denunciar.

Perdas: condenação (-15) e os custos das cartas.
Objetivo pessoal "Aumentar a influência": chegar a 70. Só o ganho passivo
de um mandato inteiro leva a cerca de 53, então é preciso atuar.

Partidos (efeitos leves):
- +1 para cada governista quando uma lei é sancionada.
- +1 para cada membro da oposição quando um projeto de autor governista é rejeitado ou vetado.
- +1 extra na denúncia feita por alguém da oposição.

## 3.2 Impostos

Fictícios, inspirados no Brasil, sem impostos municipais. Cada imposto tem
4 níveis (Baixo, Moderado, Alto, Muito alto). Moderado é o ponto de partida
e não muda nada; cada passo acima rende mais e cobra um efeito contínuo,
cada passo abaixo alivia e rende menos. O mesmo imposto só muda de novo
depois de 3 meses.

Federais (Presidência), por passo acima do moderado:
- Imposto de renda: +2 créditos/mês; -3 pontos nas condições percebidas em todas as regiões (pesa na aprovação de todos).
- Imposto sobre consumo: +2 créditos/mês; +0,3 de pressão do custo de vida por mês.
- Imposto sobre empresas: +2 créditos/mês; -0,3 de atividade e -0,2 de emprego por mês.

Estadual, sobre circulação de mercadorias (Governador da região):
- Caixa da região recebe 0,5 crédito/mês no moderado, ±0,5 por passo.
- -3 pontos nas condições percebidas só naquela região por passo; +0,06 de custo de vida nacional por mês.
- O Governador investe o caixa em serviços (0,25 ponto por crédito, até 5 créditos por vez), com crédito para ele na região.
- Governo regional sem jogador investe sozinho quando o caixa junta 4 créditos, com notícia.

Calibração (`npm run simulate`, 30 mandatos com 6 bots): serviços terminam
em ~72 (antes ~63), por isso a meta do objetivo "Melhorar os serviços"
subiu de 65 para 75 (cerca de 1 em 3 cumpre).

## 4. Efeitos e causalidade

Efeitos podem ser:
- Imediatos.
- Programados para uma data.
- Recorrentes por um período.
- Condicionais.

Cada efeito registra:
- Fonte.
- Autor.
- Apoiadores.
- Região.
- Valor.
- Data.
- Visibilidade.

Cada contribuição deve ser aplicada uma única vez.

Evitar crescimento ilimitado:
- Indicadores ficam entre 0 e 100.
- Programas possuem manutenção.
- Benefícios semelhantes têm retorno reduzido.
- Efeitos temporários expiram.

Não aplicar um efeito mensal sem identificar se ele é cumulativo
ou apenas um modificador temporário.

## 5. Leis

Fluxo simplificado:
1. Rascunho.
2. Protocolado.
3. Pauta da Câmara.
4. Votação da Câmara.
5. Revisão do Senado.
6. Votação do Senado.
7. Sanção ou veto.
8. Vigência.
9. Eventual contestação.

Rejeição encerra a versão atual.
Emenda material no Senado devolve a versão alterada à Câmara.
Limite de duas devoluções; depois disso, arquivar ou apresentar novo projeto.

Valores iniciais:
- Prazo para colocar em pauta: 2 meses.
- Expiração sem pauta: arquivamento com registro público.
- Janela de votação: 0,75 mês.
- Prazo de sanção: 1 mês.
- Ausência de sanção ou veto no prazo: sanção automática, como regra do jogo.

Projetos usam opções estruturadas:
- Setor.
- Região.
- Investimento.
- Duração.
- Contrapartida.

Texto livre pode ser justificativa, mas não cria efeitos mecânicos.

## 6. Bancadas virtuais

Cada casa possui cinco bancadas fictícias com pesos iguais.

Por bancada:
apoio = compatibilidade + beneficioRegional + acordos - custoPolitico

Cada componente tem faixa definida na configuração.
Aprovar exige mais de 50% do peso total da casa.

O presidente da casa:
- Controla a pauta dentro de limites.
- Pode negociar acordos.
- Registra apoio público.

Ele não controla sozinho os votos das bancadas.
Seu apoio modifica uma tendência limitada, sem garantir aprovação.

Acordos guardam promessa, contrapartida, validade e cumprimento.

## 7. STF simplificado

Colegiado com cinco votos:
- Um voto do jogador que ocupa a presidência.
- Quatro votos de membros virtuais.

Contestações precisam apontar uma regra da constituição fictícia do jogo.

Regras iniciais:
- Competência do cargo.
- Existência de autorização orçamentária.
- Respeito ao procedimento legislativo.
- Ausência de benefício pessoal explicitamente proibido.

O jogador pode:
- Priorizar processo dentro do limite.
- Solicitar informação.
- Votar.
- Publicar fundamentação.

Os votos virtuais seguem critérios e perfis documentados.
O jogador não inventa decisões fora das opções permitidas.

## 8. Investimentos

Investimento nacional e estrangeiro são caminhos viáveis.

Cada proposta combina:
- Empregos.
- Custo público.
- Prazo.
- Infraestrutura exigida.
- Dependência externa.
- Retorno.
- Contrapartidas.
- Risco de atraso.

Exemplo:
Programa nacional custa mais no início e amplia capacidade local.
Fábrica estrangeira pode gerar empregos mais cedo, mas exigir incentivo.

Resultados dependem das condições da proposta.
Não vincular origem nacional ou estrangeira a sucesso automático.

## 9. População

Quatro perfis de preferência:
- Trabalho e renda.
- Ambiente de negócios.
- Serviços públicos.
- Integridade institucional.

São perfis abstratos de interesse, não categorias exclusivas de pessoas reais.

Cada região mantém pesos desses perfis, cuja soma é 1.

A avaliação combina:
- Condições nacionais.
- Condições regionais.
- Confiança no personagem.
- Promessas cumpridas.
- Resultados atribuídos.
- Escândalos conhecidos.

Condição inicial neutra produz aprovação próxima de 50.

Atualização mensal:
novaAprovacao = 0,8 * aprovacaoAnterior + 0,2 * avaliacaoAtual

Isso reduz mudanças bruscas.
Eventos extraordinários podem aplicar choques limitados.

Fatos secretos não influenciam eleitores antes de serem conhecidos.

Confiança por cartas tem teto de 70: opções de transparência sem custo,
repetidas a cada mês, levavam a confiança a 90 e garantiam a reeleição.
Acima de 70, só promessas cumpridas e denúncias sobem a confiança.
Perdas por cartas valem sempre.

## 10. Autoria e crédito

Um projeto registra participação de:
- Autor.
- Executor.
- Apoiadores.
- Opositores.
- Responsáveis por emendas.

Distribuição inicial do crédito:
- Autor: 35%.
- Executor: 35%.
- Apoiadores: 30%, dividido entre eles.

Se o mesmo personagem acumular funções, somar participações.
Se faltar uma categoria, redistribuir proporcionalmente entre as presentes.

Oposição não recebe automaticamente crédito por resultado negativo.
Considerar se houve alerta registrado e coerente com a consequência.

## 11. Redes sociais e imprensa

O feed é uma apresentação dos acontecimentos do motor.

Cada notícia deve apontar para um evento real da partida.

Categorias:
- Anúncio.
- Resultado.
- Crítica.
- Elogio.
- Investigação.
- Pesquisa.
- Escândalo.

Opiniões podem divergir, mas fatos mecânicos não podem ser inventados.

Comunicados dos jogadores:
- Podem explicar posições.
- Podem registrar promessas.
- Possuem efeito limitado.
- Não anulam resultados ruins.
- Não apagam evidências.

Usar modelos de texto no MVP.
IA generativa futura pode variar redação, sem alterar resultados.

## 12. Corrupção

Não existe escolha permanente de alinhamento.
O jogador decide em cada oportunidade.

Separar:
- Tesouro público.
- Recursos legais de campanha.
- Recursos clandestinos pessoais.

Uma proposta clandestina informa ao destinatário:
- Vantagem.
- Conduta solicitada.
- Prazo.
- Risco aproximado.

Ao aceitar:
- Registrar esquema privado.
- Criar evidência oculta.
- Aplicar ganho.
- Agendar oportunidades de descoberta.

Modelo inicial de descoberta:
- Risco mensal por esquema: 5%.
- Investigação ativa adiciona 15 pontos percentuais.
- Reincidência adiciona 5 pontos por esquema adicional.
- Limite: 80%.

Avaliar uma vez por esquema por mês, com sorteio persistido.
Os parâmetros exatos não aparecem para outros jogadores.

Etapas:
1. Esquema oculto.
2. Indício.
3. Investigação.
4. Evidência.
5. Decisão.
6. Consequência.

Suspeita e culpa devem ser estados diferentes.

Consequências iniciais:
- Perda de confiança.
- Perda de influência.
- Multa sobre recursos pessoais.
- Restrição temporária de candidatura após decisão concluída.

Não implementar expulsão definitiva de jogadores no MVP.

## 13. Eleições

Calendário de cada mandato:
- Meses 1 a 41: governo.
- Início do mês 42: candidaturas.
- Fim do mês 43: fechamento das candidaturas.
- Meses 44 a 48: campanha.
- Fim do mês 48: apuração e sucessão.

O governo continua funcionando durante a campanha.

Cada personagem escolhe um cargo disputável.
Para o MVP, todos os seis cargos são disputáveis como licença de design.
Isso não representa o sistema real de escolha desses cargos.

Cargos sem candidato humano recebem candidatos virtuais.

Cada eleitor virtual vota por cargo usando uma pontuação:
- Aprovação regional: 40%.
- Confiança pública: 25%.
- Entregas e promessas: 25%.
- Campanha: 10%.

Normalizar componentes entre 0 e 100.
Usar conversão probabilística com semente persistida para distribuir votos.
A mesma semente e o mesmo histórico devem produzir o mesmo resultado.

Candidato virtual (todo cargo tem um, mesmo com candidato humano):
um adversário médio, não um figurante.
- Aprovação: base 60, mais uma força sorteada para a disputa toda (±10) e uma variação por região (±10).
- Confiança 57, entregas 55, campanha 20.
- Calibrado com `npm run simulate`: bots que entregam mas não fazem campanha vencem cerca de 2 em 3 disputas.
  Quem passou o mandato parado perde; quem entrega e faz campanha vence na maioria, mas não sempre.

Empate:
1. Maior confiança pública.
2. Maior pontuação de entregas.
3. Sorteio auditável com semente.

Pesquisas:
- Estimativas com margem de erro.
- Não são o resultado definitivo.
- Não revelam informações privadas.

## 14. Redistribuição de cargos

Após a eleição:
1. Fixar os vencedores humanos em seus cargos.
2. Reunir humanos derrotados.
3. Reunir cargos restantes.
4. Excluir, para cada derrotado, o cargo que ele disputou.
5. Encontrar uma atribuição completa por matching bipartido.
6. Sortear entre atribuições válidas usando a semente.

Não usar sorteio guloso: ele pode deixar o último jogador sem opção.

A presença de candidatos virtuais e o total de seis cargos permitem
manter posições disponíveis. Se não existir atribuição válida por mudança
futura nas regras, criar uma função de oposição com ações próprias.

Nenhum humano fica sem papel.
Projetos e processos pertencem ao país e continuam após a sucessão.

## 15. Resultados e vitória

O jogo combina resultado coletivo e desempenho pessoal.

Pontuação pessoal inicial:
- 40% contribuição para resultados.
- 25% confiança pública.
- 20% objetivo pessoal.
- 15% trajetória eleitoral.

Cada objetivo deve permitir progresso por ações próprias do personagem.

Objetivos públicos ou secretos podem incluir:
- Melhorar serviços.
- Entregar infraestrutura.
- Aumentar influência.
- Vencer eleição.
- Acumular recursos clandestinos.

Todo objetivo deve ser viável em mais de um cargo.

Condição coletiva crítica:
- Estabilidade abaixo de 10 por três meses consecutivos; ou
- Serviços abaixo de 10 por três meses consecutivos.

Ao atingir condição crítica, encerrar com colapso e mostrar as contribuições
para o resultado. Objetivos pessoais não convertem colapso em vitória plena.

## 16. Baralho inicial

Criar 30 cartas distribuídas em:
- 8 projetos.
- 6 crises.
- 5 investimentos.
- 4 articulações.
- 3 fiscalizações.
- 2 esquemas.
- 2 comunicações.

Exemplos:
- Hospital regional.
- Formação profissional.
- Recuperação de estradas.
- Incentivo industrial.
- Modernização energética.
- Programa de saneamento.
- Digitalização de serviços.
- Apoio à pesquisa.
- Enchente.
- Apagão.
- Surto sanitário.
- Greve.
- Alta de preços.
- Falha logística.
- Fábrica estrangeira.
- Expansão de empresa nacional.
- Centro de distribuição.
- Projeto de exportação.
- Polo tecnológico.
- Acordo de bancada.
- Emenda regional.
- Apoio condicionado.
- Ruptura de aliança.
- Auditoria de obra.
- Denúncia de contrato.
- Pedido de transparência.
- Propina em contratação.
- Financiamento clandestino.
- Entrevista nacional.
- Prestação de contas.

Cada carta deve ter opções, custos, condições, expiração e efeitos definidos.