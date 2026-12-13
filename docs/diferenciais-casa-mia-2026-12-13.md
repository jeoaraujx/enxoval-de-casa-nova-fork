# Diferenciais do Casa Mia (13/12/2026)

Entrega das cinco ideias do documento "Casa Mia: o que é igual, o que é diferente e o que construir", mais a "casa toda com cadeado" no plano gratuito. Tudo foi construído sobre o Nino com Claude Haiku 5.5 (`docs/nino-haiku-jev-2026-12-13.md`).

- **Branch:** `claude/diferenciais-casa-mia`, criada a partir de `claude/nino-haiku-jev-yruxeu`.
- **Estado:** commits locais. O envio ao GitHub ficou com o responsável, porque o ambiente da entrega não tinha permissão de escrita no repositório.

## O que cada recurso faz

| Recurso | O que a pessoa vê | Doc |
|---|---|---|
| Casa toda com cadeado | O plano gratuito monta a casa inteira. Dois cômodos ficam abertos e os outros aparecem com cadeado: dá para ver os itens, mas não dá para mexer. "Abrir todos os cômodos" leva aos planos. | [casa-toda-com-cadeado](./casa-toda-com-cadeado-2026-12-13.md) |
| Da assinatura à chave | No topo do planejamento aparece uma linha do tempo, mês a mês, da assinatura até a entrega das chaves. As etapas podem ser marcadas como feitas e a pessoa pode criar as suas. A etapa "Medir o apê" abre as medidas da sala. | [da-assinatura-a-chave](./da-assinatura-a-chave-2026-12-13.md) |
| Cabe no meu apê | A pessoa anota as medidas dos espaços de cada cômodo e de cada item. O app diz se o item cabe, se fica apertado ou se não cabe, e lê as medidas pelo link do produto (5 leituras por dia no plano gratuito, 100 no pago). | [cabe-no-meu-ape](./cabe-no-meu-ape-2026-12-13.md) |
| Meu condomínio | Vizinhos entram por um código de convite. Lá dentro indicam prestadores, marcam "também contratei", criam listas de interesse e compartilham as Medidas da planta para os outros copiarem. | [meu-condominio](./meu-condominio-2026-12-13.md) |
| Cole a lista que você já tem | A pessoa cola um texto e vê uma prévia separada por cômodo antes de importar, com opção de desfazer. A importação respeita o cadeado: linhas de cômodo trancado não são enviadas e podem ser movidas para um cômodo aberto. | [colar-lista-e-cha-com-cotas](./colar-lista-e-cha-com-cotas-2026-12-13.md) |
| Chá com cotas | Um presente caro pode ser dividido em cotas. O convidado reserva uma cota e paga o valor dela por Pix. | [colar-lista-e-cha-com-cotas](./colar-lista-e-cha-com-cotas-2026-12-13.md) |

## Decisões principais (foco em conversão)

- **O gratuito mostra a casa toda e tranca o excesso.** A pessoa enxerga o valor do plano pago, em vez de receber uma lista cortada. O paywall tem um título próprio para "bateu no cadeado" (`LIMIT_REACHED_LOCKED_ROOM`).
- **Ficam abertos no gratuito** o plano mês a mês até a chave, o Meu condomínio e as Medidas da planta. Esses recursos criam o hábito e trazem os vizinhos. A cobrança vem do que eles puxam: cômodos trancados, a cota de leituras de medidas e a cota diária do Nino.
- **Nada bloqueia a tela.** Não foi criado nenhum botão flutuante novo. O "+" some na tela do condomínio e o desfazer fica dentro da própria linha.
- **O cadeado vale em todos os lugares.** Ele vale nas medidas (só leitura em cômodo trancado), na colagem de lista, na cópia de planta (tudo ou nada) e nas propostas do Nino (com aviso).
- As decisões de cada recurso estão na seção "Decisões tomadas sem consulta" de cada doc.

## Referências de design

- `npm run design:refs` trouxe **loom**, **nuxt** e **ysl**. A escolhida foi a **loom**, pela hierarquia calma, por ter uma única ação principal e por usar cartões tingidos.
- Foram feitas três variações sobre a loom:
  - **A, cartão de abertura macio com lista limpa (implementada):** um cartão tingido com `--cm-sand` e `--cm-olive-soft`, cantos de 18 px, título em Fraunces e uma única ação terracota. Abaixo dele vem uma lista agrupada por espaço em branco.
  - **B, faixa terracota na largura toda:** descartada, porque pesa no celular e compete com a ação principal.
  - **C, navegação em pílulas com cartões compactos:** descartada, porque as pílulas transbordam em 320 px.
- Cada recurso consultou mais referências, só como inspiração de estrutura:
  - **Chave:** aljazeera, meta, algolia e ollama.
  - **Condomínio:** vodafone e lovable.
  - **Cadeado:** starbucks, docker e sentry.
  - **Medidas:** docker, cal, ferrari, threads e gitbook.
  - **Colar e cotas:** opencode.ai, dell-1996 e resend.
  - **Plantas:** bitbucket e lovable.
- Nenhuma cor, fonte, logo ou texto de terceiros entrou no projeto. Tudo usa `--cm-*`, o tema Linho Terracota e as fontes Fraunces e Nunito.

## Como validar

```bash
npm ci
npm run lint && npm run build
npm run db:up
npm run test:locked-rooms-db && npm run test:handover && npm run test:handover-db \
  && npm run test:fit && npm run test:room-spaces-db && npm run test:condo && npm run test:condo-db \
  && npm run test:condo-floor-plans && npm run test:condo-floor-plans-db && npm run test:paste-list \
  && npm run test:paste-list-db && npm run test:housewarming-quotas && npm run test:housewarming-quotas-db
# Telas (precisam do navegador do Playwright: npx playwright install chromium)
npm run test:locked-rooms-ui && npm run test:handover-ui && npm run test:fit-ui \
  && npm run test:condo-ui && npm run test:paste-list-ui && npm run test:housewarming-quotas-ui
```

## O que rodou e o que não rodou (ambiente da entrega)

- **Passaram:**
  - `lint` e `build`.
  - Todos os testes de unidade e com banco dos recursos novos.
  - A suíte existente: `nino`, `nino-db`, `ai-db`, `freemium-db`, `analytics`, `app-routes`, `housewarming`, `housewarming-db`, `planning-db`, `purchase-plan`, `billing-db`, `catalog*`, `onboarding-db` e as demais da lista do CI.
- **Não rodaram:**
  - Os testes de tela (`*-ui`) e a conferência visual em 320, 375 e 425 px, porque não havia navegador.
  - `test:shared-cache`, porque não havia Redis.
  - `test:fiscal-billing-db`, `test:jev-check` e `test:catalog-pricing-db`, porque exigem as simulações do Postman nas portas 4910, 4902 e 4912. Nenhum dos três está no CI.
  - As evals do Nino com o modelo real, porque não havia chave.

## Estado

O trabalho está pronto para revisão e falta abrir o PR. A base é `develop` depois do PR do Nino, ou então a própria `claude/nino-haiku-jev-yruxeu`.
