# Casa toda com cadeado no plano gratuito (2026-12-13)

Branch: `claude/dif-cadeado` (a partir de `854142f`). Estado: implementado e testado localmente (servidor, Nino e interface); teste de interface escrito, mas não executado (sem navegador do Playwright neste ambiente).

## O que mudou

Antes, o enxoval gratuito nascia cortado: só 2 cômodos e até 10 itens por cômodo, e o resto do plano se perdia. Agora a pessoa recebe a casa toda e vê o que falta abrir.

- **Casa toda desde o começo.** O enxoval gratuito nasce com todos os cômodos e itens do plano do funil (ou do modelo padrão). Os `FREE_PLAN_LIMITS.environments` (2) primeiros cômodos, na ordem do plano, ficam abertos; os outros ficam trancados.
- **Vagas guardadas no banco.** Nova coluna `categories.free_slot` (boolean) e `enxovais.free_slots_assigned_at` (timestamptz), em `server/lockedRooms/schema.ts`. Reordenar cômodos não muda quem está aberto.
- **Marcação preguiçosa.** Enxoval gratuito antigo ou que voltou ao gratuito (sem vagas marcadas) recebe as vagas na primeira leitura ou escrita: os 2 primeiros por `sort_order`. Um único `UPDATE` com CTE, protegido por `free_slots_assigned_at IS NULL`, evita corrida.
- **Plano pago não tem cadeado.** Mensal, passe e fundador: `locked` sempre `false`, sem vagas. Convidados herdam o plano do dono (o `effectivePlanSql` já resolvia isso).
- **Servidor recusa escrita em cômodo trancado** com 403 e `code: LIMIT_REACHED_LOCKED_ROOM`: criar, editar, mover (de e para cômodo trancado), mudar situação, reordenar e apagar item; renomear e apagar cômodo trancado; ofertas (`itemOffers`), documentos e notas (`itemDocuments`: enviar, apagar, marcar leitura); compras e parcelas e preço passam pelo `PATCH /items/:id`, que já é guardado; importação passa pelo `POST /items`. Leitura (listas, documentos, downloads, exportação) continua livre.
- **Abrir um cômodo.** `POST /api/categories/:id/open` com `{ enxovalId }` usa uma vaga livre (rate limit 30 por 10 minutos). Apagar um cômodo aberto libera a vaga. Sem vaga: 403 `LIMIT_REACHED_LOCKED_ROOM`.
- **Criar cômodo à mão** usa uma vaga livre; sem vaga, 403 `LIMIT_REACHED_ENVIRONMENTS` com texto sobre abrir a casa toda. Criar com o nome de um cômodo trancado devolve o cômodo existente, ainda trancado.
- **Limite de 10 itens** vale só para itens novos em cômodo aberto. Itens que vieram do plano acima de 10 continuam editáveis.
- **Respostas.** `bootstrap` e o workspace devolvem `locked` por cômodo e `roomSlots: { limit, open, free }` (`null` no pago dentro de `limit`).
- **Nino.** O snapshot sabe quais cômodos estão trancados e quantas vagas livres há. Proposta em cômodo trancado (ou criando cômodo novo sem vaga) vira aviso "Este cômodo está trancado no plano gratuito" com `lockedRoom: true`; o cartão mostra "Abrir todos os cômodos" em vez de Confirmar.
- **Interface (Variação A).**
  - Cartão de abertura macio no topo do cômodo trancado (fundo `--cm-sand` misturado ao `--cm-bg`, raio 18px, título em Fraunces, uma ação terracota "Abrir todos os cômodos" e, se houver vaga, "Abrir este cômodo").
  - Itens trancados visíveis, sem caixa de marcar, arrastar ou apagar; tocar no item abre o paywall.
  - Cadeado na lista de cômodos (com texto para leitor de tela), no Meu enxoval e no modo loja (selo "trancado"); "Comprei" no modo loja em cômodo trancado abre o paywall.
  - Visão geral: "8 cômodos, 2 abertos." com quantos itens esperam e botão "Abrir todos os cômodos". O atalho "comece por aqui" pula cômodos trancados.
  - Paywall com título "Abra todos os cômodos da sua casa" e destaque com quantos cômodos e itens estão esperando.
  - Seletor de cômodo ao adicionar item marca "(trancado)".
  - Importação de planilha pula linhas de cômodos trancados (cada uma vira falha explicada) e abre o paywall uma vez no fim.
- **Analytics.** Cliente: `locked_room_tapped` com `reason` (lista fechada em `shared/lockedRooms.ts`, sem nomes). Servidor: `locked_room_opened` com `free_slots_left`.

## Decisões tomadas sem consulta (e por quê)

1. **Coluna `free_slot` + `free_slots_assigned_at`**, e não "os 2 primeiros por ordem" calculado na hora: o pedido exige que reordenar não troque quem está aberto, e a data permite distinguir "nunca marcado" de "marcado e depois apagado".
2. **Código novo `LIMIT_REACHED_LOCKED_ROOM`** para escrita em cômodo trancado, e reuso de `LIMIT_REACHED_ENVIRONMENTS` ao criar cômodo sem vaga. Assim o paywall tem título próprio para cada momento e os gráficos de conversão separam "bateu no cadeado" de "quis mais um cômodo".
3. **Reordenar cômodos é permitido** mesmo com trancados: é só organização e não dá acesso ao conteúdo. Reordenar **itens** de cômodo trancado é recusado.
4. **Cômodo trancado não pode ser renomeado nem apagado.** Apagar um trancado não libera vaga (não ocupa uma), e permitir apagar só empobreceria a lista que convence a pessoa a abrir a casa.
5. **Abrir cômodo com vaga livre pode ser feito por qualquer membro** com acesso de escrita ao enxoval, igual a criar cômodo.
6. **Itens acima de 10 vindos do plano ficam editáveis**: o limite vale para item novo, para não punir quem recebeu o plano pronto.
7. **Linha de item trancado própria (`LockedItemRow`)** em vez de esconder controles dentro do `ItemRow`: menos risco de vazar uma ação de escrita e o `ItemRow` não mudou.
8. **Evento de abertura no servidor (`locked_room_opened`)**, não no cliente: conta só aberturas que deram certo.
9. **Nino propõe mesmo assim, com aviso**: a pessoa vê o que faria e é levada ao paywall, o que converte melhor do que uma recusa seca.
10. **Lista de presentes (chá de casa nova)** já era só do plano pago; nada mudou ali.
11. **Textos de /comecar e onboarding**: procurei por "2 cômodos", "dois ambientes" e afins em `src/onboarding` e `src/components/onboarding` e não havia promessa de corte; nada a trocar.
12. **`assertCanCreateEnvironment` e `trimToLimits`** em `server/freemium.ts` ficaram como `@deprecated` (sem uso), para não quebrar ramos em paralelo que ainda os importem.
13. **Importação**: pular as linhas de cômodo trancado no cliente evita 403 e paywall repetidos por linha; o servidor recusaria de qualquer forma.

## Referências de design consultadas

`npm run design:refs` (API do GitHub deu 401, usou a lista do README): **starbucks**, **docker**, **sentry**.

- Inspirou: uma única ação cheia por grupo, com a secundária em contorno da mesma altura (docker); espaço em branco no lugar de divisórias entre cartões e superfície quente em vez de branco puro (starbucks).
- Descartado pelo filtro da marca: botões sempre em pílula, botão flutuante de pedido, dourado como cor de status, sombras empilhadas (starbucks); rótulos em fonte mono e faixas escuras (docker, sentry). Cores, fontes e textos ficaram nos `--cm-*`, Fraunces e Nunito.

## Como validar

```bash
export DATABASE_URL="postgres://postgres@localhost:5433/postgres?host=/tmp/pg"
node --import tsx tests/locked-rooms-db.mjs
node --import tsx tests/freemium-db.mjs
node --import tsx tests/onboarding-register-db.mjs
node --import tsx tests/nino-db.mjs
node --import tsx --test tests/nino.mjs
npx tsc --noEmit
npm run build
# Com o app rodando e um navegador do Playwright instalado:
LOCKED_ROOMS_UI_URL=http://localhost:3000 node tests/locked-rooms-ui.mjs
```

Manual: criar conta gratuita pelo funil com 6 ou mais cômodos; ver o cadeado nos cômodos a partir do 3º; tocar num item trancado (abre o paywall); apagar um cômodo aberto e usar "Abrir este cômodo" num trancado.

## O que não rodou

- `tests/locked-rooms-ui.mjs` (Playwright): não há navegador neste ambiente e o download está bloqueado. Só passou em `node --check`.
- Verificação visual em 320, 375, 390, 414 e 768 px: não feita no navegador pelo mesmo motivo; está coberta pelo teste de interface acima quando ele rodar.
- `tests/housewarming-db.mjs` falha também sem esta mudança (o teste espera a resposta pública sem `publicCode`); não toquei em nada de chá de casa nova.

## O que falta

- Rodar `tests/locked-rooms-ui.mjs` e as specs Playwright existentes no CI ou numa máquina com navegador.
- Adicionar os scripts `test:locked-rooms-db` e `test:locked-rooms-ui` ao `package.json` e o `test:locked-rooms-db` ao CI.
- Atualizar `design/inventario/inventario.md` com o cartão de cômodo trancado, a linha de item trancado e o resumo da casa.
- Registros da casa (`HomeRecords`) e exportações seguem só leitura; qualquer ação de escrita nova sobre itens precisa passar por `assertRoomUnlocked` / `assertItemRoomUnlocked`.
