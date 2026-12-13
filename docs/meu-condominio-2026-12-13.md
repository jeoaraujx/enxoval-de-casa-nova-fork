# Meu condomínio: indicações de vizinhos e compras em grupo

**Data:** 13/12/2026
**Estado:** implementado na branch `claude/dif-condominio` (commits locais, sem push). Falta rodar o teste de tela no navegador (ver "O que não rodou").

## O que mudou

Quem comprou na planta precisa de box, armário, cortina, tela, gás e instaladores, e as indicações do grupo de WhatsApp somem. Agora cada empreendimento tem uma página só para moradores, dentro do app:

- **Tela nova** `/app/condominio` (ou `/app/:enxoval/condominio`), view `condo` em `shared/appRoute.ts`. Não depende do enxoval.
- **Entradas:** cartão "Meu condomínio" na visão geral (Meu Lar), item no menu do workspace (celular) e item na barra lateral (computador). **Nenhuma aba nova** na barra inferior.
- **Sem condomínio:** cartão de abertura "Junte os vizinhos do seu prédio", ação principal "Criar a página do meu condomínio" e secundária "Entrar com um código", mais três linhas de "como funciona".
- **Com condomínio:** cartão de abertura com o nome, quantos vizinhos, e a ação principal "Chamar vizinhos" (WhatsApp por `https://wa.me/?text=`, copiar convite e, quando o aparelho tem, `navigator.share`). Abaixo, em lista limpa:
  - **Indicações:** serviço (lista fixa de 13), prestador, nota de 1 a 5, comentário, faixa de preço opcional, contato só com a marca "O prestador autorizou compartilhar este contato", "Também contratei" (um por pessoa). Filtro por serviço em chips que rolam dentro da própria faixa.
  - **Compras em grupo:** título, serviço, descrição, contagem de interessados, "Tenho interesse" que marca e desmarca. Ninguém vê quem marcou; o texto explica que a negociação é combinada fora do app.
- **Convite:** `/app/condominio?codigo=XXXX` guarda o código no aparelho por 7 dias (`src/condo/invite.ts`), atravessa login, cadastro e onboarding e abre a tela com o código preenchido. Sem conta, o link abre a tela de **criar conta** (não a de entrar). Não existe página pública com dados do condomínio.
- **Moderação mínima:** quem escreveu apaga; a organização (quem criou) oculta e mostra de novo; qualquer membro denuncia (tabela `condo_reports` + log `condo.report`, sem tela de admin por enquanto). A organização também pode trocar o código se ele vazar.

### Servidor

- `server/condo/schema.ts` (`migrateCondo`, chamada em `server/migrations.ts`): tabelas `condos`, `condo_members`, `condo_recommendations`, `condo_endorsements`, `condo_interest_lists`, `condo_interests`, `condo_reports`.
- `server/condo/routes.ts` (`registerCondoRoutes`, chamada em `server/routes.ts`), todas em `/api/condos`:
  - `GET /condos`, `POST /condos`, `POST /condos/join`, `GET /condos/:id`
  - `PATCH /condos/:id/me`, `DELETE /condos/:id/me` (sair), `POST /condos/:id/code` (trocar código)
  - `POST /condos/:id/recommendations`, `DELETE /condos/:id/recommendations/:rid`, `POST /condos/:id/recommendations/:rid/endorsements`, `DELETE /condos/:id/endorsements/:eid`
  - `POST /condos/:id/lists`, `POST /condos/:id/lists/:lid/interest`, `POST /condos/:id/lists/:lid/close`, `DELETE /condos/:id/lists/:lid`
  - `POST /condos/:id/moderation` (organização), `POST /condos/:id/reports`
- `shared/condo.ts`: listas fixas, limites, código de convite, classificação do contato (`contactLink`) e tipos das respostas.
- `server/condo/code.ts`: código de 8 caracteres com `crypto.randomInt`, alfabeto sem 0/O/1/I/L (31^8, cerca de 8,5 × 10^11).

### Segurança e privacidade

- Toda rota exige sessão (o middleware geral já cobra) e quem não é membro recebe **404**, inclusive com id inválido.
- Entrar pelo código: `rateLimit` de 30 tentativas por IP a cada 15 minutos **e** 5 códigos errados por conta a cada 15 minutos (depois disso, 429 até com o código certo).
- Escritas com `rateLimit` (60 por 10 min por IP; interesse, 120; criar condomínio, 10 por hora) e limites de tamanho no servidor e no banco (`CHECK`).
- Nada de HTML: o React mostra tudo como texto, quebras de linha com `white-space: pre-line`. Caracteres de controle e marcas de direção são recusados. O contato vira link só se for claramente telefone (10 a 13 dígitos, vira `tel:+55...`) ou `https://` com domínio de verdade, sem usuário/senha nem porta; `@perfil` e o resto ficam como texto.
- Nenhuma resposta leva e-mail, nome da conta, foto, bloco ou unidade de outra pessoa (o teste confere). O apelido não aceita "@".
- O código vai sempre no corpo do pedido, nunca no caminho; o analytics só vê o modelo de rota `/app/condominio`.

### Medições (sem textos, sem código)

- Servidor (`server/productAnalytics.ts`): `condo_created` (`has_city`, `has_nickname`), `condo_joined` (`has_nickname`), `condo_recommendation_added` (`service`, `rating`, `has_contact`, `has_price_range`), `condo_interest_toggled` (`interested`, `service`, `created_list`).
- App (`src/analytics/events.ts`): `condo_invite_shared` (`channel`: whatsapp, copy, native) e `condo_entry_opened` (`source`).

## Decisões tomadas sem consulta (e por quê)

| Decisão | Motivo |
|---|---|
| Tudo aberto no gratuito: criar, entrar, ler, indicar, também contratei, interesse | A feature é canal de aquisição: cada morador chama os vizinhos. Travar aqui corta o convite. A conversão vem de quem entra pelo convite e passa a montar o enxoval no app |
| Link de convite abre em **criar conta** quando não há sessão | Quem recebe no grupo do prédio quase sempre ainda não tem conta; menos um clique até o cadastro |
| Código guardado no aparelho por 7 dias | Sobrevive ao cadastro, à confirmação de e-mail (às vezes em outra aba) e ao onboarding, que trocam de página |
| Limite de 3 condomínios por conta como regra fixa (`CONDO_LIMIT`, 409), **não** como paywall | Está no brief como limite absoluto e evita abuso; vender "mais condomínios" não faz sentido para quem mora em um |
| Quem sai: indicações e "também contratei" ficam, sem autor, como **Vizinho(a)** | A indicação continua útil para o prédio e a pessoa deixa de ser identificável. Interesses saem da contagem (a contagem é de moradores atuais) e listas abertas dela são encerradas (ninguém negociaria por ela) |
| Organização que sai passa o papel para quem entrou primeiro; o último a sair apaga o condomínio | Página nunca fica sem moderação, e não sobra condomínio vazio |
| Qualquer membro vê e compartilha o código | O brief quer que cada morador chame os vizinhos. Para o caso de vazamento, a organização troca o código (o antigo deixa de valer; quem entrou continua) |
| Quem cria uma lista já conta como interessado | A lista nasce com 1 e não com 0, o que convida os próximos |
| Faixa de preço em opções fixas (até R$ 500; 500 a 2.000; 2.000 a 5.000; acima de 5.000) | Evita texto livre com valores exatos ou dados de quem contratou e permite comparar |
| "Data" da indicação = mês e ano da publicação | Não pedir mais um campo; a data exata não ajuda a decidir |
| Quem indicou não pode dar "também contratei" na própria indicação | Evita inflar a nota |
| Média de nota = nota de quem indicou + notas visíveis de quem também contratou | Simples e explicável |
| Conteúdo oculto: some para os vizinhos; a organização e quem escreveu continuam vendo, marcado como "Oculta" | Quem escreveu entende o que aconteceu; a organização pode desfazer |
| Denúncia não oculta nada sozinha | Evita que poucas pessoas derrubem uma indicação; a equipe olha a tabela. Ocultar fica com a organização |
| Apagar pede confirmação (diálogo) | Não há desfazer para indicação e lista |
| Bloco e unidade guardados só para a pessoa | Brief pede privados; ficam prontos para uma futura versão que mostre "mesmo bloco" com consentimento |
| O "+" do enxoval some na tela do condomínio | Ele adiciona itens do enxoval e cobriria conteúdo; nenhum botão flutuante novo foi criado |
| Sem aviso de paywall nesta tela | Nenhum limite de plano aqui (decisão acima) |

## Referências de design

O brief comum já fixou a linguagem desta leva: **Variação A, cartão de abertura macio + lista limpa**, inspirada na referência **loom**. `npm run design:refs -- loom --random 2` trouxe **loom** (indicada), **vodafone** e **lovable** (aleatórias); os arquivos ficaram só no diretório temporário do sistema.

- loom: aproveitado o cartão tingido de abertura com uma só cor de ação, espaço em branco como separador e texto com altura de linha folgada. Descartado o raio enorme (72 px) e a cor cobalto: o cartão usa 18 px e tinta de areia/sálvia com linho; a ação é o terracota `--cm-action`.
- vodafone: descartada (títulos em caixa alta pesados e foto editorial não combinam com a marca).
- lovable: aproveitado "sem sombras pesadas, fundo creme"; descartada a contenção por bordas (a lista limpa separa por espaço).

## Como validar

```bash
npx tsc --noEmit                                 # lint do projeto
node --import tsx --test tests/condo.mjs         # código de convite, contato, apelido, texto do convite
node --import tsx --test tests/app-routes.mjs    # rota /app/condominio
export DATABASE_URL=...                          # Postgres (npm run db:up)
node --import tsx tests/condo-db.mjs             # rotas com banco (criar, entrar, limites, 404, contato, moderação, sair)
npm run dev                                      # em outro terminal
CONDO_UI_URL=http://localhost:3000 node tests/condo-ui.mjs   # 320, 375, 390, 414 e 768 px
```

Na mão: crie um condomínio, use "Chamar vizinhos", abra o link numa janela anônima (deve abrir em criar conta), cadastre, passe pelo onboarding e confira que a tela abre com o código preenchido.

## O que rodou e o que não rodou

- Rodou aqui (Postgres local): `tsc --noEmit`, `npm run build`, `tests/condo.mjs` (7), `tests/condo-db.mjs`, `tests/app-routes.mjs` (5), `tests/analytics.mjs` + `onboarding-metrics.mjs`, `tests/nino.mjs`, `tests/logging.mjs` + `document-privacy.mjs`, `nino-db`, `freemium-db`, `invitations-db`, `onboarding-register-db`, `admin-api`, `ai-db`. Todos passaram.
- **Não rodou:** `tests/condo-ui.mjs` e qualquer conferência visual. O navegador do Playwright não existe neste ambiente e o download está bloqueado. O arquivo foi conferido com `node --check`. O CSS foi escrito para 320 px (botões de 44 px, campos de 16 px, chips rolando dentro da faixa, `overflow-wrap: anywhere` nos nomes), mas isso não substitui ver a tela.

## Para depois

- Seção "Medidas da planta" (feature Cabe no meu apê): o condomínio tem `id` uuid estável e a tela tem o lugar marcado no fim de `src/routes/CondoRoute.tsx`.
- Tela de admin para `condo_reports` (hoje: tabela + log `condo.report`).
- Conta apagada sendo a única organização: o condomínio fica sem organização (os membros continuam). Promover alguém automaticamente nesse caso.
- Mensagem própria na tela de criar conta quando a pessoa chega pelo convite ("Crie sua conta para entrar no condomínio").
- Avisar por e-mail quando uma lista de interesse passa de N vizinhos (gancho de reengajamento).
