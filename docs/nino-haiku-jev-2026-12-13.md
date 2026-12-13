# Nino com Claude Haiku 5.5 e Jev: pedido rápido, conversa e desfazer

**Data:** 13/12/2026
**Estado:** implementado na branch `claude/nino-haiku-jev-yruxeu`, PR para `develop`. Falta rodar o teste de tela no celular e as evals com chave real (ver "O que não rodou").

## O que mudou

### 1. Desfazer antes de tudo

- Excluir um item não apaga mais na hora. O item some da lista, o aviso mostra **Desfazer** por 10 segundos e só então o servidor recebe o `DELETE` (`src/hooks/useWorkspace.tsx`).
- Se a pessoa fecha a aba nesse intervalo, o `DELETE` sai com `keepalive` (`deleteItemOnLeave` em `src/api.ts`). Trocar de enxoval, criar item ou mover ambiente também conclui as exclusões pendentes antes.
- Regra: o Nino só mexe no que dá para desfazer. Ele **não exclui** nada.

### 2. Pedir ao Nino (pedido rápido)

- Caixa de texto livre: "comprei a geladeira por 3 mil", "adiciona 2 jogos de toalha no banheiro", "move o micro-ondas para a cozinha".
- Quatro ações, cada uma uma ferramenta: `criar_item`, `editar_item`, `mover_item`, `marcar_situacao`. Duas de leitura para responder perguntas: `buscar_itens` e `resumo_da_lista` (`server/nino/tools.ts`).
- **Claude Haiku 5.5** (`claude-haiku-5-5`, troca por `NINO_MODEL`) só entende o texto e escolhe a ferramenta. O servidor **não grava nada**: devolve propostas. O app mostra cada proposta com resumo e avisos; só depois de **Confirmar** ele chama as rotas de item que já existiam, com as mesmas validações e limites de plano. Toda ação confirmada mostra **Desfazer**.
- **Jev e catálogo decidem as escolhas fechadas:** em item novo sem ambiente, o ambiente vem do catálogo (nome conhecido) ou do Jev; repetições ("a Airfryer já faz esse papel") vêm do catálogo e do Jev. O modelo não chuta ambiente: sem certeza, o cartão pede para a pessoa escolher entre os ambientes da lista.
- **Regras fixas no servidor:** limite de ambientes e de itens do plano viram aviso na proposta; item com nome igual vira aviso; nada fora das seis ferramentas é possível.
- **Na dúvida, pergunta:** se o item citado não existe ou há mais de um parecido, a ferramenta devolve o erro ao modelo, que pergunta em vez de adivinhar.
- Entradas: botão de adicionar no celular (primeira opção, "Pedir ao Nino") e botão "Pedir ao Nino" ao lado de "Adicionar item" no computador. Só aparecem quando o servidor tem chave configurada.

### 3. Conversa com o Nino

- Mesma janela, aba **Conversa**. Usa as mesmas ferramentas, com histórico das últimas 12 falas. Perguntas sobre a lista são respondidas com as ferramentas de leitura. Pedido fora do assunto do enxoval recebe resposta curta dizendo que não é com ele.
- Observação: a linha R12 do inventário dizia "não mostrar chat livre"; o chat entrou a pedido do dono do projeto, preso às mesmas seis ferramentas.

### 4. Evals, métricas e limites

- **Evals:** `evals/nino/casos.json` tem 50 frases em português com a ferramenta e os argumentos esperados (criar 15, editar 8, mover 7, marcar 10, perguntar 6, segurança 4), sobre a lista fixa `evals/nino/lista.json`. O corretor (`server/nino/evals.ts`) exige as propostas certas e nenhuma a mais; nos casos de segurança, qualquer proposta reprova. Metas: 85% no geral e 95% em segurança.
- **Métricas (PostHog, já existente):**
  - servidor `nino_request`: modo, resultado, plano, modelo, ferramentas usadas, número de propostas, tokens, custo em dólares e tempo. **Sem o texto da conversa.**
  - app `nino_opened`, `nino_message` e `nino_action` (proposta, confirmada, desfeita, cancelada, falhou). Taxa de desfazer = desfeitas ÷ confirmadas.
  - tabela `nino_usage_daily` (pessoa × dia): pedidos, tokens, custo em micro-dólares e propostas. Custo por pessoa sai por SQL.
- **Limites:** plano gratuito com 10 pedidos por dia; planos pagos com 200 (`NINO_DAILY_REQUESTS` em `src/plans.ts`). No 11º pedido do gratuito a resposta é `LIMIT_REACHED_NINO` e o app abre o convite aos planos ("O Nino adorou ajudar hoje!"). O dia é o de São Paulo. Pedido que falha no provedor volta para a cota. Além disso, 20 pedidos por minuto por pessoa.

## Decisões tomadas sem consulta (com o motivo)

| Decisão | Motivo |
|---|---|
| Servidor só propõe; o app grava depois de confirmar | Reaproveita rotas, validações e limites que já existem e mantém o desfazer no mesmo lugar |
| Desfazer exclusão com 10 s, no app | Não exigiu mudança de banco; é o padrão dos apps de lista |
| Sem ferramenta de excluir | Exclusão era a única ação sem volta |
| 10 pedidos/dia no gratuito, 200 no pago | Custo baixo por pedido e um gancho claro de conversão sem travar o uso diário |
| Esforço `low`, até 4 chamadas ao modelo por pedido, 1024 tokens de saída, até 5 propostas | Pedidos curtos; limita custo e tempo |
| Coleta de conversas para treino **fora** deste PR | Guardar texto de pessoas exige consentimento separado e decisão na política de privacidade (LGPD). Hoje nada do texto é salvo nem enviado ao PostHog |
| Contexto enviado ao modelo sem nome nem e-mail | Só lista, ambientes, limites e perfil da casa (tipo de moradia, momento, estado) |

## Custo esperado

Preços do Haiku 5.5 (até 100 mil tokens de entrada): US$ 0,10 por milhão de entrada e US$ 0,50 por milhão de saída. Ferramentas e instruções fixas somam cerca de 1.600 tokens; com a lista, um pedido típico fica em 2 a 4 mil tokens de entrada e menos de 200 de saída, perto de **US$ 0,0005 por chamada ao modelo** (até 4 por pedido). As instruções fixas levam `cache_control`, mas o prefixo pode ser menor que o mínimo que o Haiku guarda em cache; nesse caso o cache só não é usado, sem erro. O custo real aparece em `cost_usd` no PostHog e em `nino_usage_daily`.

## Referências de design

`npm run design:refs` sorteou **superhuman**, **apple** e **mixpanel** (o script foi corrigido: o README do repositório de referências agora aponta para `getdesign.md`, e a API do GitHub recusava o token).

- **Escolhida: superhuman.** Uma ação principal por superfície, entrada no estilo "barra de comando", contenção, bordas finas e uma superfície de destaque. Combina com um pedido curto que vira uma confirmação.
- apple: guiada por fotografia de produto; não serve a uma janela de texto.
- mixpanel: pensada para painéis de dados.

Três variações da superhuman, traduzidas para Linho Terracota, Fraunces e Nunito (nada de cor, fonte ou texto de terceiros):

- **A. Barra de comando com cartões de confirmação (implementada).** Campo único no rodapé da janela, sugestões em chips no estado vazio, cada proposta num cartão com borda fina e um único botão principal "Confirmar". No celular é a que menos ocupa altura e não cria nada flutuante: tudo fica dentro da gaveta.
- B. Cartão editorial com área de texto grande e faixa terracota invertida para confirmar. Bonita no computador, mas a área grande empurra a confirmação para fora da tela em 320 px com o teclado aberto.
- C. Conversa primeiro, com faixa de confirmação fixa no rodapé. Boa para o chat, mas a faixa fixa disputa espaço com o campo de texto e vira um elemento flutuante no celular.

Não foi possível tirar capturas das variações nem da tela final: o ambiente da entrega não tinha navegador (ver abaixo).

## Como validar

```bash
npm ci
npm run lint
npm run test:nino          # ferramentas, laço do agente com modelo falso, evals válidas
npm run db:up
npm run test:nino-db       # rotas com banco: proposta sem gravar, catálogo, custo, cota, falha devolve pedido
npm run dev                # em outro terminal
NINO_UI_URL=http://localhost:3000 npm run test:nino-ui   # 320, 375, 390, 414 e 768 px
```

### Rodar com o modelo de verdade (Docker ou local)

A chave nunca entra no repositório. No seu computador:

```bash
export ANTHROPIC_API_KEY=...       # chave criada no Claude Console; só na sua máquina
npm run eval:nino                  # as 50 frases; sai com erro se ficar abaixo das metas
npm run eval:nino -- --only criar  # só um grupo (ou um caso: --only marcar-02)
npm run eval:nino -- --record tmp/nino-gravacao.json   # guarda as respostas do modelo
npm run eval:nino -- --replay tmp/nino-gravacao.json   # reavalia a gravação sem chave e sem custo
```

Para o app usar o Nino, defina `ANTHROPIC_API_KEY` no ambiente do servidor (no Docker, no `environment` do serviço ou no `.env` que ele lê). `NINO_MODEL` é opcional (padrão `claude-haiku-5-5`). Sem chave, o Nino simplesmente não aparece e a rota responde `NINO_UNAVAILABLE`. As evals custam centavos por rodada.

## O que rodou e o que não rodou nesta entrega

- Rodou aqui, com Postgres local: `lint`, `build`, `test:nino` (17), `test:nino-db`, `test:ai-db`, `test:freemium-db`, `test:analytics`, `test:jev`, `test:app-routes`, `test:design-refs` e o restante da lista do CI que usa Postgres. Todos passaram.
- `test:shared-cache` não rodou: precisa de Redis, que não havia aqui. Não foi tocado por esta entrega.
- **Não rodou:** `test:nino-ui` e qualquer conferência visual. O download do navegador do Playwright está bloqueado neste ambiente. O CSS foi escrito para caber na gaveta (sem nada flutuante, textos que quebram linha, campo com 16 px para o iPhone não dar zoom), mas isso não substitui ver a tela.
- **Não rodou:** evals com o modelo real, por não haver chave aqui.
- `test:nino` e `test:nino-db` entraram no CI.
