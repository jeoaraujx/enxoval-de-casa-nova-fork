# Cabe no meu apê: medidas do cômodo, do item e aviso de que não cabe

**Data:** 13/12/2026
**Estado:** implementado na branch `claude/dif-medidas` (commits locais, sem push). Testes de regra e de banco rodaram e passaram; o teste de tela no celular (`tests/fit-ui.mjs`) foi escrito e não rodou (sem navegador no ambiente). Ver "O que não rodou".

## O que mudou

### 1. Espaços do cômodo

- Cada ambiente pode guardar até **12 espaços** de três tipos: **Cômodo inteiro** (um por ambiente), **Nicho ou vão** e **Porta ou passagem**. Cada um tem nome curto (até 40 caracteres; sem nome vira "Cômodo", "Nicho" ou "Porta") e largura, altura e profundidade em cm, com até uma casa decimal.
- Os campos aceitam vírgula e unidade: "1,80 m", "180cm", "1800 mm", "0,6" (número com vírgula abaixo de 10 sem unidade é lido como metro). Ao sair do campo o valor aparece convertido em cm, para a pessoa ver como foi lido. Faixa válida: 1 a 2000 cm.
- Porta pede só largura e altura (a profundidade é ignorada).
- Tabela `room_spaces` (`server/fit/schema.ts`), criada em `migrateFit`, chamada em `server/migrations.ts` depois do Nino.

### 2. Medidas do item e "onde vai ficar"

- Tabela própria `item_measurements` (1 para 1 com o item, apaga junto com ele): L × A × P, `space_id` (nicho ou cômodo do mesmo ambiente; volta a vazio se o espaço for apagado) e `source` (`manual`, `loja`, `ia`).
- No formulário do item, bloco recolhível **Medidas** (abre sozinho quando o item já tem medidas): três campos L × A × P (16 px, teclado decimal, rótulo visível, um embaixo do outro abaixo de 360 px), seletor **Onde vai ficar** e o link "Anotar/Ver medidas do cômodo". O resultado aparece ao vivo enquanto a pessoa digita.
- O aviso **nunca impede salvar**. As medidas gravam depois do item (para conferir o "onde vai ficar" com o ambiente já salvo); se só elas falharem, o formulário continua aberto com a mensagem.

### 3. Regra de "cabe" (`shared/fit.ts`, pura e testada)

- **Nicho:** compara dimensão a dimensão. Medida que falta não reprova, mas é citada ("Falta medir a profundidade do espaço."). Folga menor que 2 cm vira **Fica justo**. A mensagem diz por quanto, dimensão a dimensão: "Faltam 5 cm na largura."
- **Geladeira e afins** (geladeira, refrigerador, freezer, frigobar, adega, cervejeira, side by side, french door): pedem 5 cm de folga na largura e 5 cm atrás (`CLEARANCE_RULES`, configurável). Sem a folga, fica **justo** com o motivo ("Sobram 4 cm na largura; geladeira pede 5 cm de respiro.").
- **Porta:** considera girar o item. As duas menores medidas do item contra largura e altura da porta. Só avisa ("Não passa pela porta, nem girando: precisa de 90 cm × 100 cm e a porta tem 80 cm × 210 cm.", "Passa justo...", "Passa de lado ou deitado").
- **Cômodo:** só avisa se alguma medida passa do cômodo (o item pode girar no chão; a altura não gira).
- O resultado do item é o pior entre o lugar escolhido (ou o cômodo inteiro) e todas as portas do ambiente.

### 4. Onde aparece

- **Menu "⋯" do ambiente:** novo item **Medidas do cômodo**.
- **Lista do ambiente:** sem medidas e com pelo menos um item, cartão de abertura macio "Anote as medidas do cômodo" com uma ação principal (**Anotar medidas**) e **Agora não** (guardado no aparelho). Com medidas, vira uma linha curta "Medidas do cômodo · N espaços anotados" ou "N itens para conferir", com **Ver medidas**.
- **Diálogo "Medidas do cômodo"** (componente `Dialog` existente): cartão de abertura com o nome do ambiente e uma ação principal, lista limpa dos espaços (editar e excluir com confirmação na própria linha) e, no fim, "Itens para conferir".
- **Linha do item:** selo discreto **Não cabe** ou **Justo** com régua, e texto para leitor de tela ("Medidas: não cabe em Nicho da geladeira"). Não cria alvo de toque novo: o card já abre o item.
- **Novo item por link:** se a ficha da loja trouxe medidas, aparece "Medidas da loja: 60 × 170 × 65 cm (L × A × P)" com a caixa **Guardar no item para saber se cabe** marcada; ao salvar, as medidas vão para o item criado.
- **Link colado num item existente:** as medidas lidas preenchem os campos vazios com "Confira antes de salvar". Se a pessoa já digitou medidas, aparece a sugestão com **Usar estas medidas** / **Manter as minhas**. Nada é trocado sem a pessoa escolher.

### 5. Medidas lidas do link

- **Dados estruturados primeiro** (`server/fit/extract.ts`, função pura): JSON-LD `Product` (`width`, `height`, `depth` com `unitCode` CMT/MMT/MTR/INH e `additionalProperty`), tabelas de especificação (`tr`, `dt/dd`, `li` com dois-pontos) e texto no formato "60 x 170 x 65 cm" ou "Largura: 60 cm". Medidas de embalagem, internas e de porta aberta são ignoradas. A ordem padrão de "a x b x c" é L × A × P; cabeçalho "(A x L x P)" troca a ordem.
- O resultado vem no `extractProduct` que já existia (`dimensions`, `dimensionsSource`, `measurementsReadable` em `ScrapedProductPreview`), sem pedido a mais.
- **Só se não achar e houver `ANTHROPIC_API_KEY`:** rota `POST /api/products/measurements` usa **Claude Haiku 5.5** (`claude-haiku-5-5`, troca por `MEASURE_MODEL`), no mesmo padrão do Nino (`getNinoModel`, modelo falso nos testes). Recebe só um trecho curto (até 2000 caracteres, guardado em memória por 30 minutos na leitura do link, sem nova visita à loja na maioria dos casos), com ferramenta estrita `registrar_medidas` (largura, altura, profundidade em cm ou `null` e a frase de origem). O texto da página vai entre `<pagina>` e o prompt diz que é dado da loja, nunca instrução. Número que não aparece no trecho (em cm, mm ou m) é descartado.
- Uso e custo contados por pessoa e dia em `measure_reads_daily` (pedidos, tokens, custo em micro-dólares, achou ou não) e no evento de servidor `measure_read` (sem texto nem URL). Falha no provedor devolve o pedido à cota.

### 6. Rotas novas (`server/fit/routes.ts`, registradas em `server/routes.ts`)

| Rota | O que faz |
| --- | --- |
| `GET /api/enxovais/:id/fit` | espaços e medidas do enxoval (membro do enxoval) |
| `POST /api/categories/:id/spaces` | cria espaço (201; 409 se já há cômodo; 400 no limite de 12) |
| `PATCH /api/spaces/:id` | edita espaço |
| `DELETE /api/spaces/:id` | apaga espaço (204) |
| `GET /api/categories/:id/spaces/export` | `{ version: 1, spaces: [{ kind, name, widthCm, heightCm, depthCm }] }` |
| `POST /api/categories/:id/spaces/import` | `{ spaces, mode: 'append' \| 'replace' }` |
| `PUT /api/items/:id/measurements` | grava as medidas do item; tudo vazio apaga |
| `POST /api/products/measurements` | leitura com IA de um link já lido |

Todas exigem sessão e checam se a pessoa é membro do enxoval do ambiente, espaço ou item (id de outro enxoval ou malformado dá 404). Escritas com `rateLimit` de 120/min; leitura com IA com 20/min. Corpo validado (tipos, faixa, nome sem caracteres de controle, no máximo 12 espaços no import).

### 7. Métricas (sem nomes, medidas nem texto)

- App: `room_space_saved` (kind, action), `room_measures_opened` (entry), `item_measured` (source, has_place), `fit_warning_shown` (verdict, kind; uma vez por item e veredito), `measure_suggestion` (source, outcome).
- Servidor: `measure_read` (outcome, plan, model, tokens, custo, tempo).

## Decisões tomadas sem consulta (e por quê)

| Decisão | Motivo |
| --- | --- |
| Medidas e avisos de "cabe" são **grátis** para todos. | É o valor que a pessoa sente na hora ("ainda bem que vi antes de comprar"); esconder isso tira o motivo de voltar. A conversão vem do uso, não da trava. |
| Leitura **estruturada** do link é grátis para quem já importa por link. | Não custa nada a mais: sai do mesmo `extractProduct`. |
| Leitura **com IA**: cota própria por dia, **5 no gratuito e 100 nos pagos** (`MEASURE_READS_DAILY`), separada da cota do Nino. | Custa pouco por pedido, mas tem custo. Cinco por dia cobre quem está montando a cozinha; quem compara dezenas de produtos sente o limite e encontra o plano. Separada do Nino para uma coisa não comer a outra. |
| No limite, a rota responde **200 com `reason: 'limit'`**, sem abrir o paywall sozinho. O app mostra uma nota calma ("A leitura automática de medidas de hoje acabou. Anote à mão ou conheça os planos") e só abre o convite (`LIMIT_REACHED_MEASURE`, título "Hoje lemos muitas medidas por você!") se a pessoa tocar. | A leitura é um extra que acontece sem a pessoa pedir; abrir o paywall por cima do formulário seria agressivo e atrapalharia a anotação à mão. |
| Medidas em **tabelas novas** (`item_measurements` 1:1), não em colunas de `items`. | Não mexe nas consultas grandes de item (bootstrap, export, Nino) nem nas branches paralelas que tocam `items`. |
| Um único **Cômodo inteiro** por ambiente; porta exige largura e altura. | Sem isso a regra fica ambígua (qual cômodo vale?) e uma porta sem uma das duas não diz nada. |
| Número com vírgula ou ponto abaixo de 10 sem unidade = **metro**. | "1,80" é quase sempre 1,80 m; um item de 1,8 cm não existe no enxoval. Inteiros sem unidade são cm. |
| Ordem padrão "a x b x c" = **L × A × P**. | É a ordem mais comum nas lojas brasileiras; quando o cabeçalho diz outra, a ordem segue o cabeçalho. |
| Folga da geladeira como **total** na largura (5 cm) e atrás (5 cm), sem exigir em cima. | Manuais pedem de 2,5 a 10 cm; 5 cm é o meio, e a regra é configurável em um lugar só. |
| "Onde vai ficar" é ignorado se o espaço não é do ambiente do item (no servidor e no rascunho). | Item mudou de cômodo: o nicho antigo não vale mais. |
| Cartão de abertura só aparece em ambiente com ao menos um item, e some com **Agora não**. | Em ambiente vazio quem fala primeiro são as sugestões de itens; um convite por vez. |
| A IA só pode devolver números que estão no trecho. | Evita medida inventada; se a página não diz, o campo fica vazio. |
| Estado das medidas num store pequeno (`src/fit/store.ts`, `useSyncExternalStore`), fora do `useWorkspace`. | Mexe o mínimo no hook compartilhado e não invalida a memorização das linhas de item. Limitação: medidas que outra pessoa do enxoval anotar aparecem ao recarregar ou trocar de enxoval. |

## Pontos de integração com as outras features

- **Meu condomínio:** `GET /api/categories/:id/spaces/export` e `POST /api/categories/:id/spaces/import` (formato `RoomSpacesExport`, versão 1, sem ids). No app: `copyRoomSpaces(deAmbiente, paraAmbiente)` e `importRoomSpaces(ambiente, espaços, modo)` em `src/fit/store.ts`.
- **Da assinatura à chave** (`actionKey: 'measure'`): chamar `openRoomMeasures(categoryId, 'journey')` (exportada de `src/fit/store.ts` e de `src/components/RoomMeasures.tsx`) ou disparar `window.dispatchEvent(new CustomEvent('casamia:open-room-measures', { detail: { categoryId, entry } }))`. O `RoomMeasuresHost` montado no `App` abre o diálogo.
- **Cadeado** (ambiente travado): `registerFitRoutes(router, { requireUser, assertCategoryEditable })` aceita um gancho opcional chamado antes de toda escrita em espaços e medidas. Hoje não é passado.
- **Colar cotas:** nenhuma dependência; o `extractProduct` só ganhou campos opcionais.

## Referências de design consultadas (`npm run design:refs`)

Docker, Cal.com, Ferrari, Threads e GitBook (aleatórios). Inspirou: uma ação cheia por grupo, com a alternativa em contorno da mesma altura (Docker, GitBook); separar itens da lista por espaço e filete fino, sem cartão em cada linha (Threads); raio maior reservado para o painel que pede ação (Threads). Descartado pelo filtro da marca: cores, fontes, botões em pílula (GitBook), cantos retos (Ferrari, Docker) e faixas escuras. Tudo traduzido para `--cm-*`, Fraunces + Nunito e a Variação A.

## Como validar

```bash
export DATABASE_URL="postgres://postgres@localhost:5433/postgres?host=/tmp/pg"
node --import tsx --test tests/fit.mjs            # regra, conversão de unidades e leitura de texto (16 testes)
node --import tsx --test tests/product-scraper.mjs # leitura do link, inclui medidas nas fixtures
node --import tsx tests/room-spaces-db.mjs         # rotas, autorização, limites, export/import e leitura com modelo falso
FIT_UI_URL=http://localhost:3000 node tests/fit-ui.mjs   # tela no celular (precisa de npm run dev e Chromium do Playwright)
```

Manual: abrir um ambiente, menu "⋯" > Medidas do cômodo, anotar o cômodo, um nicho de 70 cm de largura e a porta. Abrir uma geladeira, em Medidas digitar 75 × 185 × 70 e escolher o nicho: aparece "Não cabe" no formulário e o selo na linha.

## O que não rodou

- `tests/fit-ui.mjs`: escrito no padrão de `tests/nino-ui.mjs` (320, 375, 390, 414 e 768 px; sem rolagem lateral, botões dentro da tela, alvos de 44 px, campos de 16 px, nada flutuante cobrindo botões) e conferido com `node --check`. Não rodou porque o ambiente não tem navegador.
- Telas não vistas em navegador nas larguras de 320 a 768 px; a verificação foi por tipos, build e leitura do CSS.
- Leitura com IA não rodou contra a API real (sem chave); só com modelo falso.

## O que fica para depois

- Rodar `tests/fit-ui.mjs` e conferir as telas em 320, 375 e 425 px.
- Recarregar as medidas quando outra pessoa do enxoval mudar algo (hoje só ao recarregar).
- Incluir "Leitura de medidas por link para 100 produtos por dia" na lista de vantagens do `PaywallDialog`, se o dono do produto quiser.
- Planta baixa ou foto com medidas, e medidas de embalagem para a entrega (elevador, escada).
