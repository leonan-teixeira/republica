# Plano de implementação

## Estratégia

Construir fatias jogáveis.
Validar primeiro o tempo contínuo e a negociação.
Adicionar conteúdo depois que o ciclo principal funcionar.

Os marcos abaixo representam ordem de trabalho, não promessa de prazo.

## Marco 1: sala e relógio

Entregas:
- Monorepo.
- Frontend e servidor.
- Criar sala.
- Entrar por código.
- Identidade e reconexão.
- Quatro a seis participantes.
- Sorteio dos cargos.
- Relógio oficial.
- Pausa coletiva.
- Estado persistido.

Aceitação:
- Quatro navegadores exibem o mesmo calendário.
- Todos conseguem enviar ações ao mesmo tempo.
- Não existe ordem de turnos.
- Reconectar preserva personagem e cargo.
- Pausa congela todos os prazos.

## Marco 2: primeira decisão completa

Entregas:
- Uma carta de hospital.
- Uma crise de apagão.
- Orçamento.
- Capacidade de trabalho.
- Scheduler.
- Consequência regional.
- Notícia no feed.

Aceitação:
- Custo reservado corretamente.
- Dois pedidos concorrentes não excedem o orçamento.
- Projeto termina uma única vez.
- Todos observam a mesma consequência.
- Jogador recebe aviso sobre falta de verba ou capacidade.

## Marco 3: Congresso

Entregas:
- Proposta estruturada.
- Pauta.
- Bancadas virtuais.
- Votação na Câmara.
- Revisão no Senado.
- Emenda.
- Sanção ou veto.
- Registro de autoria.

Aceitação:
- Projeto consegue percorrer o fluxo completo.
- Presidência da casa não controla todos os votos.
- Ausência de ação segue regra de expiração.
- Resto do jogo continua durante a tramitação.

## Marco 4: população e comunicação

Entregas:
- Cinco regiões.
- Quatro perfis de preferência.
- Aprovação pessoal.
- Confiança.
- Reações por templates.
- Comunicados.
- Promessas.
- Histórico de resultados.

Aceitação:
- Uma medida pode agradar um perfil e desagradar outro.
- Reações fazem referência a acontecimentos existentes.
- Repetir comunicados não cria aprovação ilimitada.
- Informações ocultas não aparecem no feed.

## Marco 5: fiscalização e corrupção

Entregas:
- Proposta clandestina.
- Aceitar, recusar ou denunciar.
- Recursos privados.
- Evidência oculta.
- Investigação.
- Colegiado simplificado.
- Consequência pública após descoberta.

Aceitação:
- Apenas o destinatário recebe a proposta.
- Descoberta usa sorteio persistido.
- Reinício não muda um sorteio já ocorrido.
- Suspeita não é apresentada automaticamente como condenação.
- Jogador continua participando após punição.

## Marco 6: eleições e sucessão

Entregas:
- Calendário eleitoral.
- Candidaturas.
- Ações de campanha.
- Pesquisas.
- Voto virtual por cargo.
- Resultado regional.
- Matching para redistribuição.
- Continuação do mandato seguinte.

Aceitação:
- Governo continua funcionando durante a campanha.
- Candidato pode perder.
- Derrotado recebe outro cargo elegível.
- Todos permanecem com função.
- Obras e investigações continuam na sucessão.
- Mesmo histórico e semente produzem mesmo resultado.

## Marco 7: baralho e experiência

Entregas:
- Trinta cartas.
- Mapa SVG.
- Gabinetes específicos.
- Agenda.
- Alertas.
- Indicadores legíveis.
- Tutorial contextual.
- Resumo final.

Aceitação:
- Cada cargo oferece decisões recorrentes.
- Nenhuma pessoa precisa ler um manual para executar a primeira ação.
- Custos, prazos e consequências são visíveis.
- Alertas não revelam segredos a terceiros.

## Marco 8: robustez

Entregas:
- Recuperação após falha.
- Limites de mensagens.
- Autorização.
- Logs.
- Backups.
- Testes críticos.

Aceitação:
- Reinício recupera a última ação confirmada.
- Queda do servidor não avança o país offline.
- Reenvio não duplica gastos.
- Participante não acessa gabinete de outro.
- Sala sem humanos conectados pausa.

## Primeiro teste com amigos

Usar duração acelerada apenas para testar:
- Um mês em 30 segundos reais.
- Mandato em 24 minutos.

Depois testar velocidade padrão:
- Um mês em 120 segundos.
- Mandato em 96 minutos.

Registrar:
- Tempo sem decisões por cargo.
- Quantidade de alertas.
- Clareza das consequências.
- Frequência de negociação.
- Entendimento da eleição.
- Sensação de influência.
- Vontade de continuar outro mandato.

Ferramentas prontas:
- `npm run report -- <CÓDIGO>` mede ritmo, ociosidade, cartas, leis, alertas e aprovação por jogador.
- O questionário abaixo aparece no jogo (recolhido) e no resumo final; as respostas entram no mesmo relatório.
- `npm run simulate` compara números antes e depois de um ajuste de balanceamento.

Perguntas:
1. Você entendeu o que podia fazer?
2. Suas decisões fizeram diferença?
3. Precisou negociar?
4. Ficou esperando outro jogador?
5. Entendeu por que ganhou ou perdeu apoio?
6. Jogaria novamente com outro cargo?

## Regras de escopo

Não expandir antes de validar:
- Estados individuais.
- Novos ministérios.
- Partidos.
- Impeachment.
- Texto livre de leis.
- IA generativa.
- Mundo persistente.

Problemas de ritmo devem ser resolvidos com regras e interface antes
de adicionar mais sistemas.

Exceção registrada: partidos (efeitos leves), impostos federais e
estaduais e governadores regionais entraram antes do teste com amigos,
por decisão do dono do projeto. Ministérios passaram a ser sempre
virtuais. Validar no teste se os novos cargos têm o que fazer.