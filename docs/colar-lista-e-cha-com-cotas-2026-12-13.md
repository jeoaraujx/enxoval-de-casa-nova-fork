# Colar uma lista e Chá com cotas (2026-12-13)

Branch `claude/dif-colar-cotas` (a partir de `854142f`). Duas features independentes, pensadas para conversão do
gratuito para o pago: a primeira tira a barreira de quem já tem uma lista pronta; a segunda torna o Chá (só do plano
pago) mais útil para presentes caros.

## 1. "Cole a lista que você já tem"

### O que mudou

- **Folha Adicionar**: nova opção **Colar uma lista** ("Fez no ChatGPT ou no bloco de notas? Cole aqui"), logo abaixo
  de **Pedir ao Nino** (`src/components/AddChoiceDialog.tsx`).
- **Estado vazio da lista**: botão de contorno **Colar uma lista que já tenho** (`src/routes/ListRoute.tsx`), quando não
  há busca nem filtro.
- **Diálogo** `src/components/PasteListDialog.tsx` + `src/pasteList.css`, em três fases:
  1. *Texto*: cartão de abertura macio, campo de 16 px, exemplo no placeholder, ação única **Separar os itens**.
  2. *Prévia*: cartão com o total encontrado e a ação única **Adicionar N itens**; aviso do plano gratuito (o que não
     cabe, com **Conhecer os planos**, que abre o `PaywallDialog` pelo `LIMIT_REACHED_EVENT`); notas do que ficou de
     fora; grupo **Escolha o cômodo** (itens sem cômodo reconhecido) e grupos por cômodo, cada item com caixa para
     desmarcar e seletor de cômodo nativo (44 px, 16 px).
  3. *Adicionando*: progresso com **Parar**.
  Depois, aviso "N itens entraram na sua lista." com **Desfazer**.
- **Leitor puro** `src/utils/pasteList.ts` (sem rede, sem IA): uma linha por item; ignora marcadores, números,
  caixas de seleção e emojis; títulos de cômodo (`Cozinha:`, `## Quarto`, `**Quarto**`, `QUARTO`, `Banheiro -`,
  `Cozinha: panela, frigideira`); quantidades (`2x`, `x2`, `2 un`, `2 jogos de`, `(2)`, `meia dúzia de`); preços
  (`R$ 1.299,90`, `1299`, `por 300`, `uns 200 reais`, `1,5 mil`, faixa pega o maior); `[x]`, `✅`, `~riscado~`,
  `comprado` → Comprado, `já temos` → Já tenho, `ganhei` → Recebido; descarta linhas vazias, com mais de 120
  caracteres, sem letras, frases e repetidas; tabela Markdown e lista numa linha separada por vírgulas; nome com
  mais de 36 caracteres é cortado na palavra e o texto inteiro vai para a anotação.
- **Servidor** `server/pasteList/routes.ts`:
  - `GET /api/enxovais/:id/paste-list/limits` → limites do plano de quem é dono do enxoval (para a prévia).
  - `POST /api/enxovais/:id/paste-list/undo` (rateLimit 30/10 min) → apaga, numa transação, só itens criados pela
    própria pessoa nos últimos 30 minutos e os ambientes novos dela que ficaram vazios.
  - Os itens continuam sendo criados por `POST /api/items` (mesmas validações e limites do plano da importação de
    planilha).
- **Eventos**: `paste_list_imported` (contagens: `count`, `failed`, `rooms`, `new_rooms`, `from_headings`,
  `from_catalog`, `chosen`, `skipped_lines`, `blocked_by_plan`, `bought`) e `paste_list_undone` (`count`). Nenhum
  texto colado vai para a análise.

### Decisões tomadas sem consulta

- **Criação pelo cliente, item a item, como a importação de planilha** (`placement: "end"`), em vez de uma rota nova
  em lote: reaproveita validação, limites do plano, catálogo e histórico sem duplicar regra no servidor. A rota nova
  só faz o que o cliente não pode fazer com segurança: ler o plano do dono e desfazer em lote.
- **Desfazer no servidor com janela de 30 minutos e só itens da própria pessoa**: um aviso de desfazer não pode
  apagar o que outra pessoa do enxoval acabou de criar ou um item antigo, mesmo com ids forjados.
- **Cômodo sugerido** para o que não tem título nem catálogo: o ambiente aberto; senão o primeiro do enxoval; senão o
  mais usado na própria lista; senão "Casa". O item fica no grupo "Escolha o cômodo" com o seletor já preenchido.
- **Títulos genéricos** ("Lista de enxoval", "Essenciais", "Total") são ignorados em vez de virar cômodo.
- **Título persiste até o próximo título**, mesmo depois de linha em branco (é como o ChatGPT escreve).
- **Limite do plano mostrado antes**, com o que passa marcado ("Cômodo além do gratuito", "Cômodo cheio no
  gratuito") e não enviado; o convite aos planos usa o paywall que já existe. Ambientes novos contam no limite.
- **Ação principal única** em cada fase; voltar ao texto e o convite aos planos são secundários.
- **Sem IA nesta versão**: o leitor é determinístico e testado. Próximo passo anotado abaixo.

### Integração com a casa toda com cadeado (13/12/2026, branch `claude/dif-integracao`)

Com o cadeado, o gratuito pode ter muitos cômodos, mas só os de vaga ficam abertos. A colagem deixou de usar o limite
antigo (total de ambientes) e passou a seguir as vagas.

**O que mudou**

- `GET /api/enxovais/:id/paste-list/limits` devolve também `roomSlots` (`{ limit, open, free }`, o mesmo de
  `loadRoomAccess`) e `lockedCategoryIds` (cômodos trancados, na ordem do enxoval; vazio no pago). A leitura marca as
  vagas de enxoval antigo que ainda não tinha (como o bootstrap já fazia).
- `fitPasteToPlan(entries, existing, limits, { fallback })` (`src/utils/pasteList.ts`):
  - cômodo existente trancado → `blocked: "locked"`, listado em `lockedRooms`; a linha não é enviada;
  - cômodo novo ocupa uma vaga livre (`limits.freeSlots`); sem vaga, as linhas vão para o cômodo sugerido aberto
    (`fallback`), registradas em `redirected` e em `targets`; sem sugerido aberto, `blocked: "environments"`;
  - o limite de itens novos por cômodo aberto continua (`"items"`), inclusive no sugerido;
  - `openRooms` lista os cômodos abertos que ainda aceitam itens, com quantos cabem.
  Sem `freeSlots`, vale a conta antiga (compatível com quem ainda chama sem o campo).
- `defaultPasteRoom` ganhou `unavailable`: o cômodo sugerido nunca é trancado. O diálogo passa só os cômodos abertos.
- **Prévia** (`PasteListDialog`): selo "Cômodo trancado" na linha, "(trancado)" no seletor de cômodo, selo "Vai para
  Cozinha" quando a linha foi para o sugerido. O aviso do plano explica cada caso, oferece **Abrir todos os cômodos**
  (paywall `LIMIT_REACHED_LOCKED_ROOM` via `openLockedRoomPaywall("paste_list")`; sem trancado, o de cômodo novo
  `LIMIT_REACHED_ENVIRONMENTS`) e, quando há cômodo aberto com espaço, **Mover N itens** com um seletor "Ou leve estes
  itens para um cômodo aberto" (mostra quantos cabem). O botão principal só libera depois que os limites chegam.
- O que vai para `POST /api/items` é só o que cabe, já no cômodo de destino. O teste com banco monta a prévia com a
  resposta da rota de limites e confere que todo item enviado volta 201.
- Analytics: `paste_list_imported` ganhou `locked_lines`, `redirected` e `moved` (contagens); `locked_room_tapped`
  aceita `reason: "paste_list"`.

**Decisões tomadas sem consulta**

- **Linhas de cômodo trancado ficam de fora por padrão**, e mover é escolha da pessoa (um botão, um destino para
  todas): o pedido era deixar claro o que está trancado; mover sozinho esconderia o cadeado e tiraria o motivo de abrir.
- **"Vaga livre" para mover = cômodo aberto que ainda aceita itens.** Mover não precisa de vaga de cômodo; o seletor
  mostra quantos itens cabem e o que passar fica marcado como cômodo cheio.
- **Cômodo novo sem vaga vai sozinho para o sugerido**, com aviso ("2 itens de Varanda foram para Cozinha"): é o que
  o brief pediu e mantém a lista inteira dentro do app; o aviso convida a abrir a casa toda.
- **Não ofereci "Abrir este cômodo" na prévia** (usar a vaga livre num cômodo trancado): a vaga livre já é usada pelo
  primeiro cômodo novo da lista, e duas formas de gastar a mesma vaga confundiriam. Fica para depois.
- **Botão principal espera os limites** ("Só um instante…"): sem isso, um toque rápido mandaria itens antes de saber
  o que está trancado.

**Como validar**

```bash
export DATABASE_URL="postgres://postgres@localhost:5433/postgres?host=/tmp/pg"
node --import tsx --test tests/paste-list.mjs   # 25 casos, 2 novos de cadeado
node --import tsx tests/paste-list-db.mjs       # limites com vagas e trancados; a prévia só manda o que o servidor aceita
PASTE_UI_URL=http://localhost:3000 node tests/paste-list-ui.mjs   # atualizado: cômodo trancado, mover e vaga livre
```

**Não rodou:** `tests/paste-list-ui.mjs` (sem navegador do Playwright; só `node --check`).

## 2. Chá com cotas

### O que mudou

- **Moradores** (`src/routes/HousewarmingRoute.tsx` + `src/components/HousewarmingQuotas.tsx`): seção **Presentes em
  cotas** na aba Montar Chá, com cartão de abertura e uma ação: **Dividir um presente** (ou **Ativar o Pix**, se
  ainda não há Pix). O diálogo **Dividir em cotas** escolhe o presente (salvo no convite, com preço, em pesquisa, sem
  reserva inteira) e divide por **Número de cotas** (2 a 20, botões de 48 px) ou **Valor por cota**, com prévia
  ("8 cotas de R$ 350,00 e a última de R$ 200,00"). Cada presente dividido mostra "X de N cotas reservadas", barra
  de progresso e quem reservou (nome, cotas, valor, recado); **Desfazer divisão** enquanto ninguém reservou; **Já
  recebi este presente** quando todas as cotas foram reservadas. A caixa de recados mostra "reservou 2 cotas de
  Geladeira (R$ 600,00)"; reservas de cota não têm "Já recebi" individual (marcaria o item inteiro).
- **Convidados** (`src/components/HousewarmingPage.tsx`): o cartão do presente mostra "Faltam X de N cotas · R$ Y
  cada" e a barra; o botão vira **Dar cotas**. O diálogo escolhe de 1 até o que falta, mostra o total, pede nome,
  e-mail e recado e, ao reservar, já entrega o **Pix com o valor** (QR Code e copia e cola) com "Confira o valor e o
  favorecido no banco antes de confirmar".
- **Servidor**:
  - Migração `server/housewarmingQuotasSchema.ts` (chamada em `server/migrations.ts` logo após o Chá): tabela
    `housewarming_quota_splits` (item, lista, total, cotas 2..20, valor ≥ R$ 10, CHECK de que a conta fecha, gatilho
    de aviso em tempo real); colunas `quotas` e `amount_cents` em `housewarming_reservations`; o índice único
    "uma reserva por item" passou a valer só para reservas inteiras (`housewarming_one_full_reservation_idx`).
  - `PUT /api/enxovais/:id/housewarming/quotas/:itemId` (`{count}` ou `{valueCents}`) e `DELETE` na mesma rota: só
    dono, só plano pago, rateLimit 60/10 min.
  - `POST /api/public/housewarming/:slug/quotas` (rateLimit 12/10 min, como as reservas): reserva N cotas com a lista
    travada (`FOR UPDATE`), idempotente por `requestId`, responde o Pix com o valor (campo 54 do BR Code).
  - `housewarmingPixPayload(pix, amountCents?)` aceita valor; sem valor o código é o mesmo de antes.
  - Página pública traz `quota` só nos itens divididos e só quando há Pix; a gestão traz `quotas` (resumos).
- **Eventos** (servidor, sem nomes): `housewarming_quota_split` (`quotas`, `mode`, `action: split|removed`) e
  `housewarming_quota_reserved` (`quotas`, `completed`).

### Decisões tomadas sem consulta

- **Valor da cota = preço ÷ cotas arredondado para cima no centavo; a última ajusta.** Por valor, a quantidade é a
  que cobre o preço e a última fica menor. Quem fecha o presente paga a cota ajustada, então a soma das reservas
  bate com o preço.
- **Cota mínima de R$ 10**: abaixo disso o Pix vira troco e a lista fica confusa.
- **Preço usado é o preço do item** (`price_cents`, sem multiplicar pela quantidade), congelado na divisão. Se o preço
  mudar depois, as cotas seguem o valor antigo e a tela avisa.
- **Cotas travadas depois da primeira reserva** (o brief pedia decidir): mudar valores com gente que já pagou cria
  cobrança errada. Para mudar, os moradores liberam as reservas (mesmo fluxo de "Liberar reserva") e dividem de novo.
- **Pix obrigatório para dividir** e não pode ser removido enquanto houver presentes divididos: a cota só faz sentido
  com o Pix direto aos moradores.
- **Mesmas regras de reserva do Chá**: mesma tabela, mesma caixa de recados, leitura, liberação e e-mail obrigatório.
  As reservas do Chá não expiram hoje; as de cota seguem igual (liberação manual pelos moradores).
- **Não divide item já reservado inteiro** e a reserva inteira é recusada em item dividido.
- **Trava**: a reserva pública trava a linha da lista do Chá (`FOR UPDATE`), o que serializa reservas da mesma lista;
  testado com 5 pedidos simultâneos para 3 cotas e 2 pedidos para a última cota.
- **"Já recebi"** fica no resumo das cotas, quando todas foram reservadas, e não em cada reserva de cota.
- **Eventos no servidor** com o id do dono como `distinctId`: o convidado não tem conta e não deve ser rastreado.

## Referências de design consultadas

`npm run design:refs` (3 aleatórias; a API do GitHub respondeu 401 e o script usou a lista do README):
`opencode.ai`, `dell-1996`, `resend`.
- Aproveitado: linhas de lista baixas separadas por filete fino (opencode) na prévia da colagem e nas cotas; uma única
  superfície sólida de destaque por tela (resend) para a ação principal terracota; tons de cartão usados como família
  por função (dell), aqui areia para abrir e oliva para aviso de plano e prévia da divisão.
- Descartado pelo filtro da marca: fonte mono única, fundo preto, cantos retos, Arial Black, marcadores ASCII,
  brilhos atmosféricos. Tudo foi traduzido para `--cm-*`, Fraunces + Nunito e os raios da Variação A.

## Como validar

```bash
export DATABASE_URL="postgres://postgres@localhost:5433/postgres?host=/tmp/pg"
npx tsc --noEmit
npm run build
node --import tsx --test tests/paste-list.mjs            # leitor da lista colada (23 casos)
node --import tsx tests/paste-list-db.mjs                # limites e desfazer
node --import tsx --test tests/housewarming-quotas.mjs   # contas das cotas
node --import tsx tests/housewarming-quotas-db.mjs       # divisão, reserva, Pix com valor, concorrência
node --import tsx --test tests/housewarming.mjs
node --import tsx tests/housewarming-db.mjs
node --import tsx --test tests/analytics.mjs tests/onboarding-metrics.mjs
# Com o app rodando e um navegador do Playwright instalado:
PASTE_UI_URL=http://localhost:3000 node tests/paste-list-ui.mjs
QUOTAS_UI_URL=http://localhost:3000 node tests/housewarming-quotas-ui.mjs
```

Manual: colar a lista de exemplo do placeholder num enxoval gratuito com 2 ambientes e ver o aviso do plano; dividir
uma geladeira de R$ 3.000 em 10 cotas, abrir o convite em outra aba, reservar 2 cotas e conferir o valor no app do
banco (sem pagar).

## O que não rodou

- `tests/paste-list-ui.mjs` e `tests/housewarming-quotas-ui.mjs`: não há navegador do Playwright neste ambiente;
  só passaram por `node --check`. A conferência visual em 320/375/390/414/768 px também não foi feita.
- `tests/housewarming.spec.ts` (Playwright): não rodou pelo mesmo motivo; os textos e papéis que ele usa foram
  mantidos para itens sem cotas.
- `tests/housewarming-db.mjs` tinha duas asserções antigas falhando já na base (`publicCode` na resposta pública e
  slug repetido agora permitido); foram atualizadas.

## O que falta / próximos passos

- Leitura com IA (Haiku) para textos bagunçados que o leitor determinístico não entende, com a mesma prévia.
- Ler medidas ("cortina 2,80 m") quando a feature de medidas existir.
- Expirar reservas de cota não pagas (o Chá todo não tem expiração hoje) e lembrete ao convidado.
- Somar as cotas no "presente de quem" do item (`gift_from`) para o agradecimento.
- Mostrar, na tela do Chá, o total recebido em cotas no resumo do topo.
