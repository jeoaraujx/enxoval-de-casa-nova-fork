# Inventário de telas: Casa Mia

> Preenchido a partir do app real em `localhost`. Itens não verificados ficam marcados como **não verificado**, com o motivo.

## 1. Metadados da captura

- **Data:** 2026-10-17
- **Ambiente:** `http://localhost:3000` (`npm run dev`, Postgres em Docker). Janela do navegador com viewport de 1536 x 674 px.
- **Versão do app / commit:** branch `homologacao`, a partir do commit `3680fc6`, com as alterações locais ainda não commitadas.
- **Conta de teste utilizada:** perfil gratuito, sem assinatura. Uma conta de teste já existente no navegador (só leitura, para as telas do app) e uma conta criada pelo fluxo de cadastro (usada para o funil `/comecar` e para marcar 14 itens como conquistados). Nenhuma credencial é registrada aqui.
- **Responsável pela captura:** Claude Code (agente), a pedido de Jeo Araujo.

## 2. Fontes consultadas

- Navegação no app real
- `docs/branding-casa-mia.md` (paleta, tipografia, voz, princípios)
- `design/inventario/referencias/enxovaly.md` (análise da referência, ideias R01 a R07)
- Código: `src/index.css`, `src/landing.css`, `src/product.css`, `src/components/*`
- `docs/onboarding-funil.md` e `docs/onboarding-funil-v2.md`: não relidos nesta rodada (o funil foi percorrido no app).

## 3. Mapa de telas

As capturas finais ficam em `design/inventario/capturas/` (reduzidas e mascaradas). As brutas ficam em `capturas-brutas/`, ignorada pelo Git. Os arquivos levam o ID da tela no nome.

| ID | Nome | Rota | Perfil necessário | Estados capturados | Captura final | Status |
|---|---|---|---|---|---|---|
| T01 | Home (landing) | `/` | público (usuário autenticado é redirecionado para `/app`, `/comecar` ou `/change-password` até a sessão expirar ou sair) | padrão (topo); seção do carrossel (depois da alteração); celular só por emulação em iframe de 390 px | `T01-landing-topo.webp`, `T01-landing-carrossel-depois.webp` | verificada (desktop); celular verificado por iframe; redirecionamento autenticado coberto por `tests/session-db.mjs` e `tests/root-access.spec.ts` |
| T02 | Entrar | `/login` | público | padrão; validação no campo; enviando ("Entrando…"); falha técnica ("Ops, tropeçamos aqui…"); credencial recusada; opção "Continuar com Google" + divisor "ou" acima do formulário e nota legal abaixo (quando habilitado no servidor); retorno de `?auth_error` | redesenho Opção 1B de 2026-12-06 (seletor segmentado `Entrar` / `Criar conta` no topo do cartão, Nino inline em faixa acolhedora ao lado do título, sem link duplicado no rodapé) + opção Google. As capturas antigas `T02-login*.webp` ficam defasadas: refazer | verificada por `tests/auth.spec.ts` (63 testes) em 320, 375, 425 e 1366 px |
| T03 | Criar conta | `/cadastro` | público | padrão (dica da senha); regras da senha ao focar ou digitar; validação no campo; enviando ("Criando sua conta…"); falha técnica; conta já existente (texto neutro); opção "Continuar com Google" + divisor "ou" acima do formulário (quando habilitado); retorno de `?auth_error` | redesenho Opção 1B de 2026-12-06 (seletor segmentado `Entrar` / `Criar conta` no topo do cartão, Nino inline em faixa acolhedora ao lado do título, sem link duplicado no rodapé) + opção Google. As capturas antigas `T03-cadastro*.webp` ficam defasadas: refazer | verificada por `tests/auth.spec.ts` (63 testes) em 320, 375, 425 e 1366 px |
| T04 | Visão geral | `/app` | autenticado (gratuito) | 0% com poucos dados; 8% com 14 itens conquistados e desconto registrado | `T04-app-visao-geral.webp`, `T04-visao-geral-conta-antiga.webp` | verificada |
| T05 | Lista de um ambiente | `/app` (clique em um ambiente da barra lateral) | autenticado | não capturado | | **não verificado** (priorizei as telas de maior valor) |
| T06 | Meu enxoval (lista de itens) | `/app` | autenticado | com itens conquistados e itens "Sem preço" | `T06-app-meu-enxoval.webp` | verificada. Vazio e item expandido: **não verificado** |
| T07 | Planejamento ("Quando comprar cada coisa") | `/app` | autenticado | perfil de gasto, faixa esperada, etapas da compra | `T07-app-planejamento.webp`, `T07-planejamento-conta-antiga.webp` | verificada |
| T08 | Ajuda do Nino (dentro do Planejamento) | `/app` (aba Planejamento) | autenticado | **removida da aba Planejamento em 2026-12-06** (código e rotas exclusivas `/api/ai/status`, `/api/ai/recommend` e `/api/ai/prioritize` limpos; sugestão por ambiente segue no rodapé de Meu enxoval via `RoomSuggestions`, e avaliação de item novo em T10 via `/api/ai/assess-item`) | `T08-app-ajuda-nino.webp`, `T08-nino-prioritarios-antigo.webp` (histórico) | removida da UI |
| T09 | Importar itens (planilha) | `/app` (modal) | autenticado | padrão | `T09-importar-planilha.webp` | verificada |
| T10 | Novo item com "Importar por link" | `/app` (modal) | autenticado | padrão. Busca por link (resultado): **não verificado**, pois exigiria acessar loja de terceiros | `T10-novo-item-importar-link.webp` | verificada (estado inicial) |
| T11 | Convidar pessoa | `/app` (modal) | autenticado | padrão (e-mail do dono coberto na captura final) | `T11-convidar.webp` | verificada |
| T12 | Descontos e cashback | `/app` (modal) | autenticado | padrão, sem descontos | `T12-descontos.webp` | verificada |
| T13 | Planos do Casa Mia (paywall) | `/app` (modal) | autenticado (gratuito) | padrão. Paywall disparado pelo limite de itens: **não verificado** | `T13-planos.webp` | verificada |
| T14 | Central de ajuda | `/app` (modal) | autenticado | escolha do assunto. Formulário de envio: **não verificado** (enviaria mensagem) | `T14-ajuda.webp` | verificada |
| T15 | Funil de entrada | `/comecar` | autenticado, sem enxoval | boas-vindas, nome, momento, data, orçamento, preocupações, plano pronto, ambientes, comparação com lista genérica, salvar | `T15-funil-*.webp` | verificada. Etapas de estado, clima, tipo de casa, pessoas, espaços, itens que já tem e estilo foram percorridas sem captura de tela |
| T16 | Esqueci minha senha | `/esqueci-senha` | público | padrão | `T16-esqueci-senha.webp` | verificada. Envio do e-mail: **não verificado** |
| T17 | Política de privacidade | `/privacidade` | público | topo da página | `T17-privacidade.webp` | verificada |
| T18 | Troca de senha obrigatória | `/change-password` | autenticado, com troca pendente | | | **não verificado**: exige conta marcada para trocar a senha |
| T19 | Redefinir senha | `/redefinir-senha` | público, com token do e-mail | | | **não verificado**: exige o link enviado por e-mail |
| T20 | Convite recebido | `/convite` | público, com token do e-mail | novo convidado e conta existente (com e-mail/senha ou Google); recuperação de `casamia:pending_invite_token` via `sessionStorage` em retorno `?auth_error=invite_email_mismatch` | | verificada por Playwright simulado (`tests/google-auth-ui.spec.ts`) em 320, 375, 425 e 1366 px; fluxo completo por e-mail depende de token real |
| T21 | Administração | `/admin` | administrador | | | **não verificado**: exige credencial própria da administração, que não foi usada |
| T22 | Página do Chá de Casa Nova (convidado) | `/cha/:codigo/:nome` | público | Cartão-Postal compacto, Hub do Convidado (Presentes e Pix), vitrine 2 colunas no mobile com filtro Só disponíveis, Pix inline com recado opcional e barra fixa no polegar | | redesenho mobile-first em 2026-12-06 (`docs/cha-de-casa-nova-hub-unico.md`); verificada por Playwright simulado (`tests/housewarming.spec.ts`) em 320, 375, 425 e 1440 px |
| T28 | Gestão do Chá de Casa Nova (Hub Único) | `/app/:id/cha` | autenticado | cabeçalho compacto, abas Montar Chá / Recados e reservas, checklist de 3 etapas, gavetas (Bottom Sheet no mobile) para convite, presentes com filtro por cômodo e Pix/publicação, barra No ar | | redesenho mobile-first em 2026-12-06 (`docs/cha-de-casa-nova-hub-unico.md`); verificada por Playwright simulado (`tests/housewarming.spec.ts`) em 320, 375, 425 e 1440 px |
| T29 | Pedir ao Nino (pedido rápido e conversa) | `/app` (modal; abre pelo botão de adicionar no celular e por "Pedir ao Nino" na lista no computador) | autenticado; servidor com `ANTHROPIC_API_KEY` | vazio com sugestões; enviando ("O Nino está pensando…"); resposta em texto; proposta com resumo, avisos e escolha de ambiente; confirmado com Desfazer; desfeito; "Confirmar os N"; erro; cota do plano gratuito e convite aos planos ao acabar | | **não verificada em navegador**: o ambiente da entrega não tinha navegador do Playwright. `tests/nino-ui.mjs` cobre 320, 375, 390, 414 e 768 px (sem rolagem lateral, botões dentro da tela, botão flutuante oculto, confirmar e desfazer) e precisa ser rodado localmente. Ver `docs/nino-haiku-jev-2026-12-13.md` |
| T30 | Casa toda com cadeado (plano gratuito) | `/app` (lista, Meu Lar e planejamento) | autenticado, plano gratuito | cômodo aberto; cômodo trancado com cadeado e "Abrir todos os cômodos"; item trancado só para leitura; resumo da casa com vagas livres; convite aos planos | | **não verificada em navegador**: o ambiente da entrega não tinha navegador do Playwright; rodar `npm run test:locked-rooms-ui` localmente (320 a 768 px). Ver `docs/casa-toda-com-cadeado-2026-12-13.md` |
| T31 | Da assinatura à chave (linha do tempo até a mudança) | `/app` (topo do planejamento de compras) | autenticado | sem data da chave (cartão de abertura); com data, etapas por mês; etapa feita; etapa "Medir o apê" abre as medidas da sala | | **não verificada em navegador**: o ambiente da entrega não tinha navegador do Playwright; rodar `npm run test:handover-ui` localmente (320 a 768 px). Ver `docs/da-assinatura-a-chave-2026-12-13.md` |
| T32 | Cabe no meu apê (medidas do cômodo e do item) | `/app` (modal; menu do ambiente, formulário do item e planejamento) | autenticado | sem espaços; espaços medidos; item cabe, aperta ou não cabe; ler medidas pelo link; cota diária de leituras; cômodo trancado só leitura | | **não verificada em navegador**: o ambiente da entrega não tinha navegador do Playwright; rodar `npm run test:fit-ui` localmente (320 a 768 px). Ver `docs/cabe-no-meu-ape-2026-12-13.md` |
| T33 | Meu condomínio (indicações, listas de interesse e Medidas da planta) | `/app/condominio` | autenticado; entrada por código de convite | sem condomínio (criar ou entrar); indicações e apoios; listas de interesse; denúncia; Medidas da planta (cartão de abertura, lista, Compartilhar e Copiar medidas com cômodos trancados desativados) | | **não verificada em navegador**: o ambiente da entrega não tinha navegador do Playwright; rodar `npm run test:condo-ui` localmente (320 a 768 px). Ver `docs/meu-condominio-2026-12-13.md` |
| T34 | Colar uma lista que você já tem | `/app` (modal) | autenticado | colar texto; prévia por cômodo; linha de cômodo trancado ("Cômodo trancado"); "Vai para X"; Mover N itens; Abrir todos os cômodos; importado com Desfazer | | **não verificada em navegador**: o ambiente da entrega não tinha navegador do Playwright; rodar `npm run test:paste-list-ui` localmente (320 a 768 px). Ver `docs/colar-lista-e-cha-com-cotas-2026-12-13.md` |
| T35 | Chá com cotas (dividir presente) | `/app/:id/cha` e `/cha/:codigo/:nome` | dono do Chá; convidado público | dividir item em cotas; vitrine com cotas restantes; reservar cota com Pix de valor da cota; cotas esgotadas | | **não verificada em navegador**: o ambiente da entrega não tinha navegador do Playwright; rodar `npm run test:housewarming-quotas-ui` localmente (320 a 768 px). Ver `docs/colar-lista-e-cha-com-cotas-2026-12-13.md` |
| T23 | Menu Exportar, histórico de preço, abertura do item | `/app` | autenticado | | | **não verificado**: o menu abre abaixo da dobra e não foi capturado |
| T24 | Checkout hospedado da Stripe | `checkout.stripe.com` (sessão criada pelo app) | usuário do app com plano selecionado | configuração de marca e cupom conferida pela API em 06/11/2026 | | Parâmetros verificados: fundo `#f8f3eb`, botão `#a34c30`, Nunito, Nino oficial e campo de código promocional. Conferência visual em 320, 375 e 425 px **não executada**, por indisponibilidade do navegador. Ver `docs/checkout-stripe-casa-mia.md`. |
| T25 | Termos de Uso | `/termos` | público | texto, fornecedor, contato e links legais | | Verificado em 06/11/2026 por Playwright em 320, 375 e 425 px, sem rolagem horizontal. Ver `docs/politicas-consumidor.md`. |
| T26 | Cancelamento e reembolso | `/reembolso` | público; envio pelo app exige sessão | política, solicitação, protocolo e erro de autenticação | | Verificado em 06/11/2026 por Playwright em 320, 375 e 425 px; imagens inspecionadas. Fluxo reutiliza a central de ajuda. Ver `docs/politicas-consumidor.md`. |
| T27 | Meu perfil (`ProfileDialog`) | `/app` (modal) | autenticado | dados básicos; Segurança da conta ("Criar senha por e-mail" para conta apenas-Google); seção "Conta Google" (conectado, bloqueio sem senha, desconectar, conectar) | | verificada por Playwright simulado (`tests/google-auth-ui.spec.ts`) em 320, 375, 425 e 1366 px |

Estados mínimos a cobrir por tela: padrão, vazio, carregando, erro, e paywall quando aplicável. Carregando e erro não foram capturados em nenhuma tela (exigiriam simular falha de rede).

## 4. Componentes recorrentes

| Componente | Variantes observadas | Telas onde aparece | Observações |
|---|---|---|---|
| Botão primário | terracota cheio (`.cm-btn-primary` na home, `.button-dark` no login/cadastro e `Adicionar item` no app); secundário com borda; fantasma | T01 a T15 | Todos usam `--cm-action` (`#a34c30`), um terracota mais escuro que o oficial, para dar contraste AA com texto branco |
| Card de item | linha com círculo de conquista, etiquetas de ambiente e semana, preço e situação | T06 | Itens conquistados ficam riscados, em oliva |
| Campo de formulário | campo com rótulo acima, ícone de mostrar senha | T02, T03, T10, T11, T16 | Em T02 e T03 o campo tem 48px e raio 10px (`.auth-shell`); nas demais telas o campo compartilhado de `.auth-form` segue com 49px e raio 7px |
| Navegação | barra lateral (Visão geral, Planejamento, Meu enxoval, ambientes); barra superior com ações; menu de vidro na home | T01, T04 a T07 | Em telas estreitas, a home usa menu recolhido |
| Mascote Nino | poses "wave" (acenando), "think" (com a pranchetinha), "happy" (feliz) e "keys" (chaves) | T01, T07, T15 e páginas públicas | Poses "celebrate" e "rest" (exclusivas da antiga Ajuda do Nino no Planejamento) removidas em 2026-12-06 |
| Aviso de cookies | cartão de 560px no desktop; faixa compacta no rodapé até 767px, com `Recusar`, `Personalizar` e `Aceitar tudo` de mesmo tamanho e estilo | Telas públicas e `/app` (menos `/admin`), só em build com chave de análise | Componente `src/components/ConsentBanner.tsx`. Não bloqueia a página: reserva espaço no fim dela (`--consent-banner-space`, `data-consent-open` no `<html>`), então o botão principal da página fica sempre alcançável rolando. Os botões do aviso quebram em linhas de largura total quando a fonte é grande e nunca saem da área visível (só o texto rola). No celular, bottom sheets, menu lateral, barra inferior, botão flutuante e avisos de rodapé sobem acima da faixa enquanto ela está aberta. Ver `docs/aviso-cookies-celular-2026-11-08.md`. |
| Carrossel de funcionalidades (novo) | tom claro (home) | T01 | Componente `src/components/FeatureCarousel.tsx`. Não aparece mais em T02 e T03 e hoje não é importado por nenhuma tela (órfão) |

## 5. Tokens visuais

### Cores

| Papel | Valor no app | Valor na marca | Divergência |
|---|---|---|---|
| Fundo geral | `#fbf3e6` (`--cm-bg`, `--color-brand-cream`) | `#FBF3E6` | nenhuma |
| Texto e títulos | `#3b2a20` (`--cm-text`) | `#3B2A20` | nenhuma |
| Primária / ação | `#c2603f` (`--cm-primary`); botões usam `#a34c30` (`--cm-action`); texto e hover usam `#a34c30` | `#C2603F` | **Intencional e já documentada no CSS**: o terracota oficial dá 4,2:1 com texto branco (abaixo de AA); os tons mais escuros dão 4,9:1 ou mais. Mantido. Recomendo registrar a exceção no manual de marca |
| Apoio / sucesso | `#5c6643` (`--cm-success`); barras e itens riscados usam tons de oliva mais claros | `#5C6643` | tons claros de oliva e de azul/verde nos cartões do Planejamento não constam na paleta oficial (são variações de superfície). Não alterado |
| Acento / informação | `#244b66` (`--cm-accent`) | `#244B66` | nenhuma |

Nenhuma cor nova foi criada nesta rodada. O carrossel usa apenas `--cm-bg`, `--cm-text`, `--cm-primary`, `--cm-primary-dark`, `--cm-accent` e os neutros já definidos em `.cm-page` (`--cm-card`, `--cm-line`, `--cm-muted`). No tom escuro, usa o creme `#fbf3e6` com transparência e `#e0c2a1`. A coluna `.auth-story` de login e cadastro já foi removida (redesenho de 2026-11-06).

### Tipografia

| Uso | Valor no app | Valor na marca | Divergência |
|---|---|---|---|
| Títulos e logotipo | Fraunces (`--font-serif`) | Fraunces | nenhuma |
| Interface e inputs | **Nunito** (`--font-sans`, importada em `src/index.css`) | DM Sans | **Divergência.** O app inteiro usa Nunito; DM Sans não é carregada em lugar nenhum. A referência Enxovaly também usa Nunito. Não troquei a fonte global (fora do escopo e afeta todas as telas). O carrossel herda a fonte do app para ficar coerente |
| Preços e números | Nunito, com figuras tabulares só em poucos pontos (`catalog-admin.css`, `onboarding.css`) | DM Sans com figuras tabulares | **Divergência.** Valores em `T04`, `T06` e `T07` não usam figuras tabulares |

### Espaçamento, raios e sombras

| Token | Valor observado | Onde aparece |
|---|---|---|
| Raio de botões | 14 px (`.cm-btn`) | home |
| Raio do quadro do carrossel | 18 px, sombra suave `0 24px 48px -28px` em café com transparência | carrossel |
| Duração e curva de transição | 0,45 s com `cubic-bezier(0.23, 1, 0.32, 1)` | carrossel e frase rotativa do hero |

## 6. Copy e tom

Verificar se as mensagens do app seguem o glossário da marca (seção 5 de `docs/branding-casa-mia.md`).

| Trecho no app | Tela | Termo proibido ou tom fora da marca | Sugestão de termo oficial |
|---|---|---|---|
| "Comprar" (botão do Passe da Casa Nova) | T13 | Termo frio de e-commerce | "Quero o Passe", como já está na home. Os botões da home já usam esse tom |
| "Comprar: 2 semanas antes" e "Atrasado · " | T06 | "Atrasado" tem tom de cobrança | "Conquistar: 2 semanas antes"; "Na fila" no lugar de "Atrasado" |
| "Mais atrasado" (ambiente com menos progresso) | T04 | Tom acusatório | "Esperando por você" ou "Próximo da fila" |
| "Preciso comprar", "Comprei" | T06 | Status em tom de e-commerce | "Quero conquistar", "Conquistei" |
| "Excluir enxoval", "Excluir ambiente" | T04 a T07 | Verbo agressivo | "Tirar da lista" / "Deixar para depois" |
| "Os planos já estão disponíveis para compra? Ainda não…" | T01 (FAQ) | **Conteúdo desatualizado**: o app já tem pagamento pela Stripe (T13) | Revisar a resposta e o aviso "nenhuma cobrança é realizada" na seção de preços |
| "Acima da faixa" (etapa da compra) | T07 | Aceitável: etiqueta em salmão suave, sem vermelho berrante | manter; o glossário sugere "Passou do limite previsto" |

Textos novos do carrossel seguem o glossário: usam "conquistou", "conquista", "riscar" e não usam "comprar" como chamada.

## 7. Lacunas e não verificado

- T05, T18 a T23 e estados de carregando e erro: ver tabela da seção 3.
- **Celular no app autenticado:** não verificado (o redimensionamento da janela não funcionou, a largura permaneceu em 1536 px). A home, o login e o cadastro foram conferidos em 390 px por meio de um iframe na mesma origem, que aplica as media queries de verdade; isso é uma emulação, não um aparelho.
- **Carrossel nas telas de login e cadastro:** a coluna da foto (`.auth-story`) e o carrossel não existem mais nessas telas desde o redesenho de 2026-11-06. Registro histórico.
- **Busca por link (T10):** o resultado não foi capturado, pois exigiria acessar loja de terceiros.
- **Funil `/comecar`:** as etapas de estado, clima, tipo de casa, número de pessoas, espaços, itens que já tem e estilo foram percorridas pelo script, sem captura.
- **Limite do plano gratuito:** na conta de teste criada, o funil gerou 165 itens em 7 ambientes sem que o paywall aparecesse, apesar da tela de salvar dizer que "entram os 2 primeiros ambientes com até 10 itens cada". Não investiguei; vale conferir se o limite é aplicado no servidor.
- **Conta usada no teste:** ao registrar a conta de teste, o navegador preencheu o e-mail e a senha salvos do dono da máquina (preenchimento automático), e a conta foi criada no Postgres local com esse e-mail. Nenhum dado foi lido ou repetido aqui. Ver a entrega para o que fazer com essa conta.

### Protótipo no Penpot (arquivo "Casa Mia", 9 páginas)

- Páginas 00 a 08: capa e índice, design system, site público, acesso e conta, onboarding (24 passos em 5 grupos), app (telas principais e diálogos), paywall e planos, admin.
- Fidelidade: T01, T40–T42 e T44–T50 seguem as capturas. As demais telas foram reconstruídas do código. Textos de descrição em T05–T13, T33–T36, T61–T63 e os cards de recursos e planos Grátis/Mensal da landing são ilustrativos.
- O Nino do protótipo é um desenho simplificado; a arte real está em `public/brand`.
- Não conferido visualmente por exportação: grupos do funil (exceto geometria), acesso e conta, admin.
- Versão mobile e estados vazio, carregando e erro (exceto T42b, T03b e T50d, que são reconstruções) não foram prototipados.

## 8. Propostas de melhoria

> Esta seção contém propostas, não mudanças aplicadas, exceto onde a coluna Status disser o contrário. Cada item só vira mudança no protótipo ou no app depois de aprovado.

| ID | Tela | Problema observado | Princípio ou heurística | Proposta | Status |
|---|---|---|---|---|---|
| P01 | Home (FAQ e preços) | A resposta "Os planos já estão disponíveis para compra? Ainda não" e o aviso de que nenhuma cobrança é realizada contradizem T13, que já vende o Passe e o plano mensal | Honestidade com o usuário | Atualizar o texto da FAQ e o aviso da seção de preços **aplicada** (2026-10-20: FAQ e aviso de preços atualizados) |
| P02 | Home e planos | O Chá de Casa Nova é prometido (home, FAQ, plano pago), mas não existe tela para o convidado | Não prometer o que não existe | Marcar como "em breve" ou priorizar a página pública (ver R04) | proposta |
| P03 | App (lista e visão geral) | Vocabulário de cobrança: "Atrasado", "Mais atrasado", "Comprar" | Glossário da marca (seção 5) | Trocar pelos termos da tabela da seção 6 | proposta |
| P04 | Todo o app | DM Sans não é usada; números sem figuras tabulares | Tipografia oficial (seção 7 da marca) | Decidir entre adotar DM Sans ou atualizar o manual para Nunito; aplicar `font-variant-numeric: tabular-nums` nos valores | proposta |
| P05 | Login e cadastro | Desde o redesenho de 2026-11-06 a coluna com a foto e o carrossel não existem mais nessas telas | Mostrar valor antes do cadastro | Decidir se o valor do produto volta por outro caminho (o aviso de cobrança já explica o que vem depois) | superada pelo redesenho |
| P06 | Home | A seção "Como funciona" e o carrossel repetem parte do conteúdo (plano, lista, lista a dois) | Clareza e economia de rolagem | Se o carrossel ficar, enxugar os passos de "Como funciona" ou trocar os slides repetidos | proposta |

### Ideias de referências (origem: `referencias/enxovaly.md`)

| ID | Tela | Problema ou oportunidade | Princípio ou heurística | Proposta | Status |
|---|---|---|---|---|---|
| R01 | Início (hero) | Mostrar o app em uso no hero, com estado real da lista | Progresso visual concreto | A home já tem o mockup "Meu Lar" com a porta em arco e o Nino. Reforçado com capturas reais do app no carrossel (seção "Por dentro do Casa Mia") | **aplicada em parte** (hero já existia; carrossel adicionado) |
| R02 | Lista por categoria | Falta de sinal claro de conclusão por categoria | Progresso visual concreto; celebração de conquistas | Barra, contagem e estado "Completo" por categoria. Dentro do app autenticado; fora do escopo desta rodada. **Aplicada em parte** em Meu Lar: barra sálvia, check e 10/10 em negrito; barra inferior e resumo a 13px, cartão de item opaco e percentual em Fraunces 40px | aplicada em parte |
| R03 | Transições gerais | Movimento pode reforçar conquistas | Confetes sutis do Nino (seção 3 da marca) | Aplicado só no carrossel: troca de slide em 0,45 s, barrinha de tempo, e sem movimento para quem pede menos movimento. Confetes não foram implementados | **aplicada em parte** |
| R04 | Página de chá (convidados) | Presentes repetidos no chá | Página de Chá de Casa Nova (seção 6 da marca) | Lista pública mostrando só o que falta e o que já foi reservado. Não aplicada: a página nem existe ainda (P02) | proposta |
| R05 | Armário / cadastro | Cadastro manual de cada peça | Inteligência prática (seção 2 da marca) | Cadastro por foto com revisão antes de salvar. Recurso novo; não aplicado. O "Importar por link" já cobre parte da dor e entrou no carrossel | proposta |
| R06 | Planejamento | Compra excessiva por insegurança | Respeito ao bolso (seção 6 da marca) | O slide "Um plano do tamanho da sua casa" destaca as quantidades ajustadas e o que não precisa ser comprado, já presentes no funil | **aplicada em parte** (copy do carrossel) |
| R07 | Chamada final | Oportunidade de tom acolhedor no fechamento da página | Acolhimento antes da cobrança (seção 2 da marca) | A chamada final da home já usa "Sem pressa. Sem cartão. Do seu jeito." O mesmo tom foi usado no carrossel. Nada alterado na chamada final | já atendida |
| R08 | Home (nova seção) | A home não nomeia as dores que o Casa Mia resolve | Respeito ao bolso; acolhimento | Seção curta "da bagunça à calma" em pares dor e solução, com as dores das personas da marca e sem culpar quem usa planilha **aplicada** (seção "Da bagunça à calma" na home) |
| R09 | Home (hero) | As duas marcas sob o botão ("Do seu jeito, no seu tempo") são genéricas | Clareza do valor | Trocar por três benefícios concretos: Primeiro Dia primeiro, quantidades na medida da casa, aviso de repetição **aplicada** (três benefícios no hero) |
| R10 | Home (abaixo do hero) | O mock mostra um resumo, não o progresso por cômodo | Progresso visual concreto | Faixa com os cômodos e o progresso de cada um, ligada ao R02 **aplicada** (faixa de progresso por cômodo abaixo do hero) |
| R11 | Funil `/comecar` | Cálculo do plano sem estado visual de espera | Nino Pensativo (seção 3 da marca) | Mensagens curtas em sequência com o Nino de pranchetinha, só quando o cálculo demorar, sem movimento para quem pede menos **aplicada em parte** (funil mantém "Montando o plano"; card "Ajuda do Nino" do Planejamento removido em 2026-12-06) |
| R12 | Home (seção do Nino) | A seção do Nino é só texto | Inteligência prática | Mock com cartões de sugestão do Nino. Não mostrar chat livre: o Jev responde com opções tipadas **aplicada** (cartões de sugestão do Nino na home) |
| R13 | Rodapé | Não há explicação de como as sugestões são feitas | Honestidade antes do cartão | Página curta "Como o Nino escolhe" no rodapé **aplicada** (página `/como-o-nino-escolhe` e link no rodapé) |
| R14 | Home (abaixo do hero) | Categorias da lista só em texto | Progresso visual concreto | Cena ilustrada da casa do Nino, com cômodos que acendem conforme os itens são riscados | proposta |
| R15 | Home (hero) | Pouca transparência de como o plano é montado | Inteligência prática | Chips de contexto (metragem, moradores, orçamento) sobre o mockup, sem loop com movimento reduzido | proposta |
| R16 | App (Nino) | Registrar presentes e compras exige abrir formulários | Acolhimento; inteligência prática | Registrar por mensagem ao Nino. Claude Haiku 5.5 entende o texto e chama ferramentas; Jev e catálogo decidem ambiente e repetições; nada é salvo sem confirmar e tudo pode ser desfeito (T29) | **aplicada** (2026-12-13) |
| R17 | Home | Dores do Primeiro Lar não aparecem lado a lado com a alternativa | Persona "Primeiro Lar" (seção 8 da marca) | Seção comparando planilhas e blogs com o Casa Mia, sem culpar o usuário | proposta |
| R18 | Lista | Tudo parece igualmente urgente | Regra do Primeiro Dia | Agrupar por "Dia 1", "Primeiro mês" e "Depois" | proposta |
| P07 | Home (preços) | O título "Comece de graça" convive com teste de 2 dias com cartão e, abaixo, "nenhuma cobrança é realizada" (ver P01) | Honestidade com o usuário | Alinhar título, aviso e FAQ ao modelo real de cobrança **aplicada** (2026-10-20: título, aviso e FAQ alinhados ao teste de 2 dias) |

## 9. Carrossel de funcionalidades

Componente `src/components/FeatureCarousel.tsx`. Hoje nenhuma tela o importa (órfão); antes era usado na home e na coluna da foto de login e cadastro. Avança sozinho a cada 6,5 s, um slide por vez; pausa com o mouse ou o foco; tem setas, pontos com barrinha de tempo e botão de pausa; não avança sozinho com `prefers-reduced-motion`.

| Ordem | Funcionalidade | Captura | Por que entrou |
|---|---|---|---|
| 1 | Plano sob medida | `carrossel-01-plano.webp` (T15) | É o primeiro valor percebido: lista pensada para o clima, a casa e os moradores, sem o que não precisa comprar |
| 2 | Lista por cômodo | `carrossel-02-lista.webp` (T06) | O núcleo do produto: riscar item por item |
| 3 | Planejamento: quando comprar | `carrossel-03-quando-comprar.webp` (T07) | Responde "o que primeiro e quanto gastar" |
| 4 | Nino | `carrossel-04-nino.webp` (T08) | A voz da marca e a ajuda de priorização |
| 5 | Importar por link | `carrossel-05-link.webp` (T10) | Tira trabalho do usuário (nome, foto, preço) e acompanha queda de preço |
| 6 | Visão da casa | `carrossel-06-visao-geral.webp` (T04) | Progresso, dinheiro investido e economia |
| 7 | Lista a dois | `carrossel-07-lista-a-dois.webp` (T11) | Dor central da persona "Ninho a Dois" |

Ficaram de fora: descontos e cashback (cabe no slide 6), importar planilha (nicho) e Central de ajuda. O Chá de Casa Nova não entrou porque a tela não existe.
