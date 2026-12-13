# Da assinatura à chave: plano mês a mês até a mudança

**Data:** 13/12/2026
**Estado:** implementado na branch `claude/dif-chave` (commits locais, sem push). Testes de lógica e de banco passaram aqui; o teste de tela não rodou (sem navegador neste ambiente).

## O que mudou

Quem comprou na planta passa meses esperando a chave. O Planejamento (`/app/plano`) ganhou, no topo, a seção **Até a chave**:

- **Cartão de abertura** (tingido de areia, uma ação principal terracota):
  - sem data nenhuma: "Conte quando as chaves devem chegar..." com **Informar a previsão das chaves**;
  - só com a data da mudança: "Até a mudança", usando a mudança como referência, com a mesma ação principal;
  - com a previsão: "Faltam N meses para a chave" (ou "As chaves chegam este mês", "Chaves na mão, agora é a mudança"), o resumo do mês atual e a ação principal **Adicionar etapa**; "Mudar a previsão" fica como botão de texto.
  - quem foi convidado vê o plano e mexe nas etapas, mas a previsão é de quem criou o enxoval (mesma regra da data da mudança).
- **Linha do tempo vertical**, uma coluna, do mês atual até o mês da mudança (no máximo 48 meses). Cada mês mostra:
  - as **etapas** do mês (marcar como feita com **Desfazer**, **Mudar o mês**, **Esconder**);
  - as **compras** cuja semana sugerida (ou escolhida) cai no mês, com total aproximado (itens sem preço usam o meio da faixa do perfil de gasto e isso é dito na tela);
  - o **orçamento do mês** (parcelas assumidas + compras planejadas contra o teto mensal), só para quem usa orçamento. Passar do teto aparece em salmão, "Passou do limite previsto em R$ X".
  - marcas: "Este mês" (com fundo leve e ponto terracota no trilho), "Chaves" e "Mudança".
  - meses seguidos sem etapa nem compra viram uma linha só ("Fevereiro a abril de 2027: meses tranquilos").
  - etapas por fazer de meses que já passaram ficam juntas antes do mês atual, em "De meses anteriores" com a etiqueta "Ficou para trás" em areia e a frase "Tudo bem, ainda dá tempo" (o manual proíbe "atrasado" e "pendente").
- **Etapas do catálogo** (`shared/handover.ts`, dados): conferir cronograma e contrato (-6), medir a planta (-4, `actionKey: 'measure'`), orçar armários e box (-3), reservar instaladores (-2), pedir agendamento da vistoria (-1), vistoria de entrega com "O que conferir" (portas, janelas, tomadas, pisos, vazamentos) (0), ligação da luz (0), ligação do gás (0), instalar tela, box e armários (0), limpeza pós-obra (+1) e mudança (na data da mudança; sem ela, +1). Textos curtos, sem citar empresas.
- **Etapa própria:** título de até 80 caracteres e mês obrigatório. O texto é guardado como texto e nunca interpretado como HTML.
- **Etapas escondidas** ficam num "N etapas escondidas" no fim, com "Mostrar de novo".

### Dados

- `enxoval_handover (enxoval_id PK, keys_expected_on date, off_plan boolean)`.
- `handover_steps (id, enxoval_id, step_key, title, month_override, done_at, hidden, created_by, ...)`, com índice único `(enxoval_id, step_key)` para as etapas do catálogo. Tudo apaga junto com o enxoval (`ON DELETE CASCADE`).
- **Recálculo sem gravar meses:** o mês de uma etapa do catálogo nunca é gravado; sai da previsão (`stepMonth` em `shared/handover.ts`). Só o mês escolhido à mão vai para `month_override`. Assim, mudar a previsão recalcula sozinho as etapas que a pessoa não moveu, e as movidas ficam onde ela pôs. "Voltar para a sugestão" grava `null`.
- **Criação preguiçosa:** as etapas do catálogo são criadas na primeira leitura em que há previsão das chaves ou data da mudança (e quando a previsão é salva). Se o catálogo ganhar etapas novas, elas aparecem na leitura seguinte.
- Migração: `migrateHandover` em `server/handover/schema.ts`, chamada por uma linha em `server/migrations.ts`.

### Rotas (`server/handover/routes.ts`, registradas por uma linha em `server/routes.ts`)

| Rota | Quem | O quê |
|---|---|---|
| `GET /api/enxovais/:id/handover` | quem participa | estado: previsão, "na planta", data da mudança, `canEditDate`, etapas |
| `PUT /api/enxovais/:id/handover` | só quem criou (403 para convidado) | `keysExpectedOn` (AAAA-MM-DD ou null) e `offPlan` |
| `POST /api/enxovais/:id/handover/steps` | quem participa | etapa própria `{ title, month: 'AAAA-MM' }` |
| `PATCH /api/enxovais/:id/handover/steps/:stepId` | quem participa | `done`, `hidden`, `month` (null volta à sugestão), `title` (só etapa própria) |

401 sem sessão, 404 para quem não participa do enxoval e para etapa de outro enxoval, 400 para entrada inválida. Escritas com `rateLimit` (60 por minuto). A previsão aceita de 3 anos atrás a 8 anos à frente.

### Código

- `shared/handover.ts`: catálogo, validação e meses (servidor e app).
- `src/planning/handover.ts`: `buildHandoverTimeline`, função pura que junta etapas, `buildPurchasePlan` e `monthlyFlow`.
- `src/components/HandoverPlan.tsx` + `src/handover.css`: a seção e os três diálogos (previsão, nova etapa, mudar o mês), todos com o `Dialog` existente (gaveta no celular).
- `src/api.ts`: `fetchHandover`, `saveHandover`, `addHandoverStep`, `updateHandoverStep`.
- `src/components/PurchasePlan.tsx`: uma linha monta a seção no topo.

### Eventos (PostHog)

- `handover_date_set` (`off_plan`): previsão salva com data.
- `handover_step_done` (`step`): chave da etapa do catálogo, ou `custom` para etapa própria. Nunca o título.

Os dois saem de `src/analytics/apiEvents.ts`, só depois de a API responder com sucesso.

## Decisões tomadas sem consulta (com o motivo)

| Decisão | Motivo |
|---|---|
| Plano mês a mês **aberto no gratuito**, inclusive etapas próprias | É o que faz a pessoa voltar todo mês durante a obra. A conversão vem do que ele puxa: itens do mês esbarram no limite de 10 por ambiente e no "cadeado" dos cômodos, e o Nino tem cota diária. Cobrar pelo plano cortaria o hábito antes de ele existir |
| Lembretes por e-mail das etapas **ficaram para depois** (candidato ao plano pago) | Exige preferências de e-mail e o fluxo de lifecycle; não é obrigatório nesta entrega |
| Teto de 20 etapas próprias por enxoval, igual em todos os planos | Só contra abuso, sem virar gancho de cobrança chato |
| Mês das etapas do catálogo calculado, nunca gravado | Recalcular pela previsão fica automático e testável; não há lote de UPDATE quando a previsão muda |
| Etapa própria sempre com mês escolhido (fixo) | A pessoa escolheu um mês de propósito; ela não deve andar quando a previsão muda |
| A previsão é de quem criou o enxoval; etapas são de quem mora junto | Mesma regra da data da mudança; marcar etapa é tarefa dividida |
| Previsão só com mês e ano na tela; guardamos o dia 15 | O meio do mês erra menos as semanas de compra quando não há data da mudança. Se o mês não muda, o dia já gravado é mantido |
| Sem data da mudança, as compras são posicionadas pela previsão das chaves | Senão o plano mês a mês ficaria sem compras para quem ainda não sabe quando muda |
| Sem previsão, a mudança serve de âncora e o mês não ganha a marca "Chaves" | O brief pede usar a mudança; marcar "Chaves" seria afirmar algo que a pessoa não disse |
| Mudança nunca antes da chave na linha do tempo | Data da mudança anterior à previsão é quase sempre dado desatualizado |
| Meses passados com etapas por fazer viram um grupo só, "De meses anteriores" | Quem informa uma chave já recebida ganharia vários meses "atrasados"; um grupo com "ainda dá tempo" é mais gentil e mais curto no celular |
| Desfazer dentro da própria linha da etapa (8 s), não um aviso flutuante | O comum desta leva proíbe elementos fixos novos; o próprio botão de marcar também desfaz |
| "Medir a planta" leva para "Cabe no meu apê" por `onAction('measure')` | A outra tela ainda não existe aqui; sem `onAction`, o botão "Anotar medidas" não aparece |
| Sem chamada ao Claude nesta feature | Tudo é regra fixa e catálogo; não há texto livre a interpretar |

## Referências de design

Consultadas com `npm run design:refs` (a API do GitHub respondeu 401 e o script usou a lista do README): **loom** (indicada pelo comum desta leva), **meta**, **algolia**, **ollama** e **aljazeera**.

- **loom (escolhida):** cartão de abertura macio e tingido, espaço em branco como agrupador em vez de caixas e linhas, uma ação forte por superfície. Traduzido para areia sobre linho (`color-mix` de `--cm-sand` com `--cm-bg`), cantos de 18 px, Fraunces e o botão terracota da marca.
- **aljazeera:** o trilho com pontos de uma linha do tempo de notícias inspirou o trilho fino com um ponto por mês; o ponto do mês atual é terracota. A cor de destaque e a densidade editorial foram descartadas.
- **meta**, **algolia** e **ollama:** vitrines de produto, faixas escuras e gradientes; nada serviu a uma lista mensal no celular.

Nada de cor, fonte, logo ou texto de terceiros foi copiado.

## Como validar

```bash
export DATABASE_URL=...                          # Postgres local (npm run db:up)
npm run lint
node --import tsx --test tests/handover.mjs      # catálogo, meses, recálculo, linha do tempo, eventos
node --import tsx tests/handover-db.mjs          # rotas com banco: previsão, etapas, autorização e validação
npm run test:purchase-plan && npm run test:planning-db && npm run test:room-suggestions
npm run dev                                      # em outro terminal
HANDOVER_UI_URL=http://localhost:3000 node tests/handover-ui.mjs   # 320, 375, 390, 414 e 768 px
```

Na mão: abrir `/app/plano`, informar a previsão, marcar a vistoria como feita e desfazer, mover "Orçar armários" para outro mês, mudar a previsão e ver que só as etapas não movidas andaram.

## O que rodou e o que não rodou

- Rodou aqui, com Postgres local: `tsc --noEmit`, `npm run build`, `tests/handover.mjs` (10), `tests/handover-db.mjs` (12 blocos), `test:purchase-plan`, `test:room-suggestions`, `test:analytics`, `test:app-routes`, `test:logging`, `test:planning-db`, `test:freemium-db`, `test:nino-db` e `test:ai-db`. Todos passaram.
- Renderização da seção conferida com `react-dom/server` num roteiro descartável (fora do repositório), nos estados: sem data, convidado sem data, só mudança, com previsão e chave já recebida. Isso pega erro de lógica, não de layout.
- **Não rodou:** `tests/handover-ui.mjs` e qualquer conferência visual (sem navegador do Playwright neste ambiente). O CSS foi escrito para uma coluna, alvos de 44 px, campos de 16 px, `overflow-wrap: anywhere` e nada fixo, mas isso não substitui ver a tela em 320 a 768 px.
- **Não rodou:** `npm run documents:check`, que lê o banco real (o schema público daqui não tem as tabelas).

## Integração (13/12/2026)

A etapa "Medir o apê" agora abre as medidas da sala (ou do primeiro cômodo aberto) do "Cabe no meu apê", pelo `PurchasePlan`.

## O que fica para depois

- Lembretes por e-mail das etapas do mês (provável recurso do plano pago), com opção de desligar nas preferências.
- Mostrar a previsão das chaves no Meu Lar e no onboarding ("comprou na planta?").
- Nas compras do mês, um atalho para ajustar a semana de cada item direto da linha do tempo.
