---
version: alpha
name: ai-memory console
description: "Operational console for the ai-memory appliance. Tokens name the values already in src/index.css (shadcn base-nova, olive). Do not invent a second palette."
colors:
  background: "oklch(1 0 0)"
  foreground: "oklch(0.153 0.006 107.1)"
  card: "oklch(1 0 0)"
  card-foreground: "oklch(0.153 0.006 107.1)"
  primary: "oklch(0.555 0.163 48.998)"
  primary-foreground: "oklch(0.987 0.022 95.277)"
  secondary: "oklch(0.967 0.001 286.375)"
  secondary-foreground: "oklch(0.21 0.006 285.885)"
  muted: "oklch(0.966 0.005 106.5)"
  muted-foreground: "oklch(0.58 0.031 107.3)"
  on-muted: "oklch(0.4732 0.0247 107.29)"
  accent: "oklch(0.966 0.005 106.5)"
  accent-foreground: "oklch(0.228 0.013 107.4)"
  destructive: "oklch(0.577 0.245 27.325)"
  destructive-foreground: "oklch(0.985 0 0)"
  border: "oklch(0.93 0.007 106.5)"
  input: "oklch(0.93 0.007 106.5)"
  ring: "oklch(0.737 0.021 106.9)"
  sidebar: "oklch(0.988 0.003 106.5)"
  sidebar-foreground: "oklch(0.153 0.006 107.1)"
  sidebar-accent: "oklch(0.966 0.005 106.5)"
  success: "oklch(0.723 0.219 149.579 / 10%)"
  success-foreground: "oklch(0.627 0.194 149.214)"
  warning: "oklch(0.769 0.188 70.08 / 10%)"
  warning-foreground: "oklch(0.666 0.179 58.318)"
typography:
  page-title:
    fontFamily: Noto Sans Variable
    fontSize: 0.875rem
    fontWeight: 500
    lineHeight: 1.25rem
  body-md:
    fontFamily: Noto Sans Variable
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.25rem
  help:
    fontFamily: Noto Sans Variable
    fontSize: 0.75rem
    fontWeight: 400
    lineHeight: 1rem
  stat-value:
    fontFamily: Noto Sans Variable
    fontSize: 1.0625rem
    fontWeight: 600
    lineHeight: 1.375rem
rounded:
  sm: 0.27rem
  md: 0.45rem
  lg: 0.45rem
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  content: 16px
  sidebar: 220px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 32px
    padding: 10px
  button-secondary:
    backgroundColor: "{colors.secondary}"
    textColor: "{colors.secondary-foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 32px
    padding: 10px
  button-outline:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 32px
    padding: 10px
  button-ghost:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 28px
    padding: 0px
  button-destructive:
    backgroundColor: "{colors.destructive}"
    textColor: "{colors.destructive-foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 32px
    padding: 10px
  shell-title:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.page-title}"
    height: 32px
  help-text:
    textColor: "{colors.muted-foreground}"
    typography: "{typography.help}"
  breadcrumb-bar:
    backgroundColor: "{colors.background}"
    textColor: "{colors.muted-foreground}"
    typography: "{typography.help}"
    padding: 8px
  stat-cell:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.stat-value}"
    padding: 16px
  op-card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.card-foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    padding: 16px
  input:
    backgroundColor: "{colors.input}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    height: 32px
    padding: 8px
  sidebar:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.sidebar-foreground}"
    width: 220px
  nav-active:
    backgroundColor: "{colors.sidebar-accent}"
    textColor: "{colors.accent-foreground}"
  quiet-fill:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    padding: 8px
  focus-ring:
    backgroundColor: "{colors.ring}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
  divider:
    backgroundColor: "{colors.border}"
    height: 1px
    width: 100%
  badge-success:
    backgroundColor: "{colors.success}"
    textColor: "{colors.success-foreground}"
    typography: "{typography.help}"
    rounded: "{rounded.sm}"
  badge-warning:
    backgroundColor: "{colors.warning}"
    textColor: "{colors.warning-foreground}"
    typography: "{typography.help}"
    rounded: "{rounded.sm}"
---

## Overview

Console operacional do ai-memory. A tela é densa, calma e subordinada ao dado: wiki, sessão, handoff e operação. A hierarquia vem de alinhamento, fio de 1px e um acento âmbar. Não é superfície de marketing.

Os tokens executáveis estão em `src/index.css` (shadcn base-nova, olive, Noto Sans Variable). Este arquivo **nomeia** esses valores. Uma tela nova não inventa hex, fonte ou tamanho.

Quando as regras competem, nesta ordem:

1. Não mudar o contrato da API nem o texto que o engine devolve.
2. Manter Solid 2 e os primitivos já existentes (`Button`, `DataGrid`, `StatStrip`, `ConfirmDialog`).
3. Deixar óbvio o que a tela mostra e qual é a ação.
4. Usar só token semântico deste arquivo e de `src/index.css`.
5. Reusar a receita de uma tela que já existe antes de desenhar outra.

Leia este arquivo antes de layout novo ou de refatorar uma tela.

## Colors

A paleta clara abaixo é o bloco `:root` de `src/index.css`. O tema escuro é o bloco `.dark` do mesmo arquivo, com os mesmos nomes. Não existe segunda paleta, e este YAML não duplica o escuro.

Use classe semântica (`bg-primary`, `text-muted-foreground`, `border-hairline`). `hairline`, `content-bg` e `sidebar-bg` são aliases de `--border`, `--card` e `--sidebar`.

| Papel | Token | Uso |
| --- | --- | --- |
| Fundo da página | `background` | Header e faixa de breadcrumb |
| Texto | `foreground` | Título, célula, parágrafo |
| Ação | `primary` | Um botão primário por superfície |
| Texto da ação | `primary-foreground` | Sobre `primary` |
| Superfície | `card` | Miolo, `StatCell`, cartão de operação |
| Silêncio | `muted` / `muted-foreground` | Hover, ajuda, descrição, breadcrumb |
| Texto sobre `muted` | `on-muted` | Etiquetas e contadores com `bg-muted` fixo: `text-on-muted` |
| Seleção de menu | `sidebar-accent` | Item ativo, sem bloco `primary` |
| Perigo | `destructive` | Confirmação irreversível |
| Fio | `border` | `border-hairline`, divisória de faixa |
| Foco | `ring` | Anel do controle |

Cor marca estado, ação ou dado. Não pinte um número de “saudável” só porque é bom. O badge de aviso usa `warning` com o texto `warning-foreground`.

Texto sobre fundo `muted` fixo usa `text-on-muted` (`--on-muted` em `src/index.css`: `color-mix(in oklab, var(--muted-foreground), var(--foreground) 25%)`): `text-muted-foreground` sobre `bg-muted` fica abaixo de 4,5:1 no claro.

`muted-foreground` no claro (`oklch(0.58 0.031 107.3)` sobre branco) mede cerca de 4.25:1 em `breadcrumb-bar` e `help-text`, abaixo de WCAG AA (4.5:1) no texto de 12px. É o cinza do appliance. Não se altera o token para calar o lint.

`badge-success` e `badge-warning` também avisam. O fundo desses tokens já é um wash a 10% e o texto é a cor forte. O lint compara os dois canais sem o papel por baixo, então o par parece falhar. Na tela o texto forte senta no wash sobre `card`. O par não muda.

O escuro usa o valor do bloco `.dark`, que é mais claro.

## Typography

Uma família: **Noto Sans Variable** (`--font-sans`). O tamanho de trabalho é o `text-sm` da plataforma.

| Papel | Token | Uso |
| --- | --- | --- |
| Título de página | `page-title` 14px / 20px, weight 500 | Uma linha no header |
| Corpo | `body-md` 14px / 20px | Parágrafo, célula, botão, `pre` e `code` do prose |
| Ajuda | `help` 12px / 16px, `muted-foreground` | Descrição do header, hint, legenda, breadcrumb |
| Valor de stat | `stat-value` 17px / 22px, weight 600 | Número do `StatCell`. O rótulo em cima é `help` |

`pre` e `code` dentro de `.prose` usam o corpo (14px / 20px), sans. Não encolhem para 12px e não sobem de entrelinha.

Mono só no CodeMirror da fonte markdown (`.cm-scroller`). Tabela, caminho, badge e `code` no chrome ficam na sans.

Não usar `text-[…]` fora desta escala. 12px existe porque a informação é secundária, não porque a tela é densa.

## Layout

O header é uma faixa compacta (`px-4 py-2`), título e controles na mesma linha, verticalmente centrados.

- Título: uma linha, `page-title`. Não é breadcrumb.
- Descrição: a linha de baixo, `help` + `muted-foreground`. Não é caminho de página.
- À direita, centrados no bloco e nesta ordem: ações da tela, idioma e tema, sino, assistente, usuário.

O breadcrumb fica **abaixo** do header, numa faixa própria (`breadcrumb-bar`): encostada no header, largura do miolo, altura mínima de 36px, parada enquanto o conteúdo rola, `border-b` de 1px (`divider`). Ancestrais são links. O último segmento é a página atual e não é link. Workspace abre a lista de projetos. Projeto abre a listagem da wiki. Pasta intermediária abre a wiki filtrada por aquele prefixo.

O miolo usa padding `content` (16px). Cada `gap` tem um dono, o pai (`flex` ou `grid`). O filho não soma margem própria.

- Dentro de um grupo de controles: 8px
- Entre blocos da página: 16px
- Sidebar: 220px

### Painel do assistente

Há um painel só, na rota raiz, ao lado da tela. Navegar não o desmonta.

- A partir de 1024px ele é uma coluna fixa à direita, abaixo do cabeçalho do sistema, que não muda de largura; só o miolo da tela encolhe. Sem fundo escurecido, sem `aria-modal`, sem prender o foco. Largura: 384px por padrão, de 320px a 576px, e o miolo da tela fica com pelo menos 320px. A divisória é o fio `border` com uma alça de 4px × 24px; ela responde ao ponteiro e ao teclado.
- Abaixo de 1024px ele é uma folha modal de 480px, no máximo a janela.
- Botão no cabeçalho da página: ícone na cor dos vizinhos (idioma e tema), aberto ou fechado; só o fundo diz que o painel está aberto.
- Cabeçalho: só o título, sem ícone, na mesma altura da faixa de breadcrumb (`PAGE_BAR`), para os fios se encontrarem; botões de 32px, como as ações da página; mensagens; campo de texto no pé. As ações são limpar e fechar.
- Depois de abrir, o painel não tira o foco da tela.
- Balões: o da pessoa à direita em `primary`; o da resposta à esquerda no fundo da página, com borda, para o código ficar igual ao da página. Só o texto e o erro vão no balão: a resposta que termina em erro tem a mesma caixa, com o texto que já havia, e as ações embaixo não ficam soltas. "Resposta interrompida" também vai na caixa quando não há texto, sem cor de erro; com texto, é uma linha abaixo dela. A resposta usa a largura toda, como consulta, desfecho de ação e fontes; a pergunta tem a largura do texto e vai até a largura toda.
- Perguntas prontas da conversa vazia quebram de linha: todas aparecem inteiras, sem rolagem lateral.
- Avisos do servidor não ficam no painel: são do sino. O sino abre o painel e envia a pergunta do aviso; ver "Notificações".
- Etapas, "pensando", fontes, "Resposta interrompida" e erro são linhas `Trace`; duas fontes de mesmo título mostram também o caminho; as etapas ficam numa linha só, em curso até o texto começar. Uma ação que espera decisão fica fora da conversa, acima do campo: ver "Cartão de ação do assistente". Na conversa fica só a linha do desfecho, quando há um.
- Ações sob a mensagem: ícones de 16px em botão de 28px, com o nome na dica. Copiar nas duas; editar em toda pergunta; boa e má resposta logo depois de copiar, numa resposta que ainda se pode avaliar, com o polegar escolhido preenchido; refazer na última resposta. Uma resposta ruim abre embaixo das ações um campo opcional, que não toma o foco e fecha com Esc. A dica de "Resposta ruim" diz, embaixo do nome, que o clique guarda a pergunta e a resposta; numa tela de toque, que não tem dica, a frase é uma linha `help` embaixo das ações até a resposta ser marcada como ruim. O resultado e o erro da avaliação são uma linha `help` no mesmo lugar. Depois delas, a resposta diz há quanto tempo chegou, em `help`, com a data completa na dica. As do último par ficam visíveis, as outras aparecem com ponteiro ou foco. Durante uma resposta ou um ditado, editar e refazer ficam no lugar, desabilitados; copiar continua valendo. Refazer some quando uma ação da resposta foi ou pode ter sido executada, mesmo com a ação cancelada depois. A resposta antiga sai no clique e aparece "Pensando…", como na primeira vez; se a nova falhar ou for parada antes de ter texto, a antiga volta, com o erro embaixo.
- Editar troca o balão por um campo no próprio lugar, com Cancelar e Enviar e as teclas do composer; enviar tira da tela o que vinha abaixo e guarda como versão anterior. Com mais de uma versão, o seletor "‹ 1/2 ›" fica sempre visível sob a pergunta e troca a pergunta e tudo abaixo dela; ele e editar também esperam a ação de um cartão em curso.
- Composer: caixa `muted`; o campo cresce até seis linhas; embaixo, microfone, "@" e imagem à esquerda e botão redondo `primary` à direita, que é enviar ou parar. Vazio, só o botão de enviar esmaece.
- Menções: "@" no composer ou no campo de edição, ou o botão "@" ao lado do microfone, abre um menu com a largura da caixa e acima dela, em dois grupos, Projetos e Páginas. Cada opção tem ícone de 16px, nome e, na segunda linha, `workspace/projeto`. Vazio, mostra projetos e páginas recentes; com texto, busca pelo começo de qualquer palavra do título, do caminho, do projeto ou do workspace, sem contar acento, uma palavra por vez: o espaço encerra. Buscando, sem resultado e falha têm uma linha de texto cada. Setas, Enter e Tab escolhem; Enter com o menu aberto nunca envia, e Esc fecha só o menu. "@nome" fica no próprio texto, com fundo de destaque enquanto vale, e deixa de valer se o nome for estragado; Backspace logo depois dela, Delete logo antes e apagar por palavra a tiram inteira, num passo só do desfazer; projeto de nome repetido vira `@workspace/projeto`. Num mesmo campo cada nome cita um item só: escolher outro item de nome já usado escreve `@Overview (projeto)`, depois `(workspace/projeto)`, depois `(caminho)`, e o balão mostra o mesmo texto. O que se digita depois de uma menção não a troca por outra. A lista acompanha a palavra que o teclado ainda compõe, e nesse estado Enter e Tab são do teclado. Até 10 por pergunta: o seguinte é recusado, com uma linha de erro `help` e o texto intacto. No balão, a menção é um link sublinhado, com o fundo de uma etiqueta. Num servidor sem menções, nada disso aparece.
- Imagens: colar, arrastar até o campo ou o botão de imagem, no composer e no campo de edição. Miniaturas de 56px acima do texto, dentro do campo, com o botão de remover de 24px sempre visível no canto; em preparo, a miniatura mostra um indicador, enviar fica desabilitado e uma linha `help` diz por quê. Tipo não aceito, arquivo que não abre, excesso e imagem que não cabe têm uma linha de erro `help` acima da caixa, com o texto e as outras imagens intactos. No balão, miniaturas de 80px acima do texto; cada uma abre a imagem num `Modal`. Com arquivos sobre o campo, ele ganha o anel de foco. Colar texto com imagem junto cola o texto. Num servidor sem imagens, nada disso aparece.
- Ditado: a barra (cancelar, relógio, onda, parar) troca os botões, não o campo. O texto entra no cursor e nunca é enviado sozinho. Esc cancela só a gravação. O foco segue a barra, mas nunca sai de um campo em que a pessoa digita. Se o servidor deixa de oferecer o ditado no meio, o microfone é solto na hora e a linha de erro diz isso. Com movimento reduzido, a onda fica parada. Erro numa linha `help` acima da caixa.

O miolo é mais estreito que a janela quando o painel está aberto. Quebra de layout de tela usa o contêiner `app` (`@max-[48rem]/app:`, `@min-[64rem]/app:`), não `md:` ou `lg:`: com o painel fechado os dois valem o mesmo. Só a sidebar, o painel e os diálogos decidem pela janela.

Tela com mais de um bloco de trabalho usa aba (`Tabs`), e a aba aberta vai no endereço (`?tab=`). Na visão geral: Resumo, Requer atenção (com a quantidade de projetos) e Atividade por cliente. No workspace, Projects é a primeira aba. Métricas é a segunda e reúne os números e a saúde da memória. Danger zone é a seguinte e só existe para quem pode mutar.

Não colocar breadcrumb, subtítulo de caminho ou hero no header.

## Elevation & Depth

Plano. Cartão de dashboard e faixa de stat não têm sombra. A separação é o fio `border`.

Overlay (`ConfirmDialog`, popover, menu) usa a superfície do primitivo. Não se redesenha a elevação na página. Ação irreversível abre `ConfirmDialog`, exceto no assistente: a confirmação fica no cartão de ação, acima do campo. Não usar `window.alert`, `confirm` ou `prompt`.

## Shapes

`--radius` é `0.45rem` (`rounded.md` / `rounded.lg`). `rounded.sm` é 0.6 desse valor. Pílula não é o chip padrão. Radio e switch continuam redondos porque a forma é o controle.

## Components

Primitivos em `src/components/ui`, instalados com `npx solidui-cli@1.0.2 add <nome>`. A camada `@ui-sdk` é beta com versão fixa. Não recriar Button, checkbox, select, dialog.

### Header

Título à esquerda, descrição embaixo, cluster de idioma, tema, sino, assistente e usuário à direita. Altura do controle do cluster: 32px. Ícone de chrome: 16px.

### Notificações

O que o servidor avisa, por pessoa e por navegador. Fica no sino do cabeçalho, nunca dentro do assistente.

- **Sino:** ícone na cor dos vizinhos, com a quantidade de erros e atenções não lidos até "9+"; sugestão não conta. O nome do botão diz a quantidade exata. Sem a rota no servidor, não aparece.
- **Painel:** popover ancorado no sino, 384px, até 36rem de altura; abaixo de 640px, a largura da janela menos 8px de cada lado. Cabeçalho fixo com título, uma linha `help` e as abas; rodapé fixo; só a lista rola. Em janela de até 20rem de altura, o painel inteiro rola, com cabeçalho e rodapé juntos. Ao abrir, o foco vai para o painel; ao fechar, para o sino.
- **Item:** separado do seguinte por um fio, sem cartão. Ícone de 16px num quadro de 32px, no tom da gravidade (`destructive`, `warning`, `muted`), e no tema claro o de atenção usa `primary`, porque `warning-foreground` fica abaixo de 3:1 sobre o quadro; a frase em `body-md` medium; onde e desde quando em `help`; as ações embaixo, à esquerda.
- **Ações:** a principal em `outline`, "Ver detalhes", ou "Resolver" quando há uma operação que resolve; "Marcar como lido" em `ghost`, que vira "Marcar como não lido" no mesmo lugar. As que perguntam ao assistente não aparecem sem ele, e ficam no lugar, desabilitadas, durante uma resposta.
- **"São projetos diferentes":** terceira ação do aviso de nome repetido, só para quem administra, em `outline`, depois das outras; sem espaço, desce para a linha de baixo, e nenhum texto é cortado. Não pede confirmação, porque tem volta. Gravando, o rótulo dá lugar ao giro só depois de 300 ms, na mesma largura e com o foco. Gravado, uma linha com `Check` em `muted` ocupa o lugar do aviso até o painel fechar: os projetos, que vale para todos, e "Desfazer". Quando outra pessoa já tinha marcado, ou não dá para saber quais pares são deste clique, "Projetos diferentes (N)" fica no lugar de "Desfazer" e abre a lista; sem a lista, só a frase, que recebe o foco. A falha é uma frase `help` em `destructive` ao lado do botão, e o aviso fica.
- **Lido e não lido:** o não lido tem um ponto de 8px à direita da frase, em `primary`; no tema escuro, em `warning-foreground`, porque `primary` fica abaixo de 3:1 sobre o painel. O lido perde o ponto, mas não o lugar dele, para a linha não se mexer; a frase fica em peso normal, a 70% de `popover-foreground`. O leitor de tela ouve "Lido" ou "Não lido" antes da gravidade. Abrir o sino não marca nada; "Resolver" e "Ver detalhes" marcam.
- **Ordem:** não lidos primeiro, depois os lidos, cada grupo com os mais graves primeiro. É feita ao abrir: marcar não tira a linha do lugar.
- **Abas:** Todas, Problemas (erro e atenção) e Sugestões, na largura toda do cabeçalho. As duas últimas levam a contagem de não lidos num `Badge`, sem zero. O sino abre em Todas. Sem nenhum aviso, não aparecem; a aba vazia diz isso numa frase.
- **Rodapé:** "Marcar todos como lidos" em `ghost`, à direita, para a aba aberta. Sem não lidos, fica no lugar, desabilitado, e não perde o foco. Para quem administra, com decisões gravadas, "Projetos diferentes (N)" em `ghost`, à esquerda; N conta pares.
- **Lista de projetos diferentes:** troca o conteúdo do painel, sem abrir outro. Voltar em `icon-sm`, à esquerda do título, recebe o foco; cada par tem os dois nomes, o workspace, quem decidiu e quando em `help`, e "Desfazer". Ao desfazer, o foco vai para o par seguinte, o anterior ou "Voltar". O painel abre sempre nos avisos, e volta a eles quando outra conta entra. A falha que ninguém viu fica no par até a lista ser aberta.
- **Vazio, carregando e falha** são estados diferentes: "Tudo em ordem" só quando o servidor respondeu e não há aviso nenhum.

### Breadcrumb

Faixa `breadcrumb-bar` com borda inferior. Link ancestral: cor `muted-foreground`, hover no `foreground`. Último item: `foreground`, weight 500, sem link.

### StatStrip e StatCell

Números de overview, briefing e resultado de operação usam `StatStrip`: uma borda, células divididas por fio. `StatCell` tem o rótulo (`help`) em cima e o valor (`stat-value`) embaixo. Não recriar o `Metric` antigo (valor em cima, rótulo embaixo).

### Tabela

A tabela usa a altura que sobra na tela. A barra de ferramentas e a paginação ficam paradas; só as linhas rolam, com o cabeçalho das colunas preso no topo e a barra horizontal no pé da moldura.

- Poucas linhas: a tabela tem a altura delas e a paginação vem logo abaixo.
- Mínimo: cinco linhas, até 320px. Se nem isso couber (janela baixa, cartão ou formulário na mesma tela, duas tabelas), a página rola.
- Trocar página, ordem, busca ou filtro volta ao topo das linhas. Filtro ou página que o servidor resolve entra em `scrollKey`.
- Paginação do servidor (`OffsetPager`) vai no `footer` do `DataGrid`, não depois dele. Quando a ordem também é do servidor, `sort={false}` tira o botão Ordenar, que só ordenaria a página aberta.
- A altura vem do `DataGrid` e do `Shell`. A tela só não quebra a cadeia: todo contêiner entre os dois leva `flex flex-auto flex-col`. Em diálogo, use `shrink`.

### Cartão de operação

`op-card`: título `body-md` medium, descrição `help`, botão `button-outline` à direita com o rótulo Executar / Run. Enquanto corre, o rótulo é o estado pendente. Checkbox é o primitivo `Checkbox`, não o input nativo com `accent`.

### Cartão de ação do assistente

Modelo D do protótipo "Assistente · Confirmação em sequência" do Pinar.

- **Quando usar:** em toda ação que o assistente propõe e que espera a decisão da pessoa, inclusive de tipos novos. Ação nova usa o `ActionCard`; não cria outro lugar nem outro formato.
- **Onde fica:** fixo entre a conversa e o campo de pergunta, uma ação por vez. Nunca dentro da conversa, nunca em janela modal. O campo continua livre, e Enter nele nunca executa a ação.
- **Anatomia:** cabeçalho com ícone, título, "1/2" com setas (só com mais de uma) e a seta que recolhe, nada mais; miolo que rola com os fatos (`dl`), a explicação, os detalhes e a prévia; parte fixa com o que falta para executar; rodapé com "Cancelar", "Prévia" e a ação, nessa ordem, à direita; se não couberem, quebram a linha. São opcionais: setas, aviso, confirmação digitada, prévia e detalhes.
- **Cancelar** (`button-outline`) está no rodapé em todos os estados, também na falha que não se repete, e só desativa enquanto a ação corre. Não há × no cabeçalho: perto da seta, um clique errado descartava a ação. O rótulo é "Fechar" quando cancelar não evita nada: um segredo à vista ou uma ação que pode ter sido executada.
- **A seta não anda:** mesma caixa, mesma distância da borda e mesma altura de linha com o cartão aberto ou recolhido, com ou sem "1/2". Quem recolhe reabre no mesmo ponto. O título fica numa linha só, cortado se preciso.
- **Fundo e borda:** os do campo de pergunta (`muted`, `border-input`), aberto e recolhido, por `ASKING_SURFACE`, que os dois usam. O que é da pessoa fazer se separa das respostas do chat, que ficam sobre `card`. Dentro dele, o campo do nome e os quadros de resultado usam `background`; o texto secundário e o de perigo usam `--asking-muted-foreground` e `--asking-destructive`, porque os tokens de sempre ficam abaixo de 4,5 sobre `muted`.
- **Botão que destrói:** liberado, vermelho cheio (`bg-destructive`, `text-background`). O vermelho claro dos diálogos parecia desativado ao lado de "Cancelar". Vale só neste cartão.
- **Botão que decide, desativado:** borda e fundo cinza próprios (`foreground` a 15% e 5%), com o rótulo em texto secundário, para aparecer sobre o cartão cinza. Vale para todos, não só para o que destrói.
- **Andamento:** um só, no botão clicado: o giro no lugar do rótulo, com a mesma largura, depois de 300 ms. O foco fica no botão, e o texto "Executando…" é só do leitor de tela. Recolhido, o giro fica ao lado da seta. "Carregando a operação…" também espera 300 ms e nunca aparece junto de outro.
- **O que falta para executar fica sempre à vista:** "Sem volta", o que impede a ação, o motivo de uma falha e a confirmação digitada ficam numa parte fixa, logo acima dos botões, nunca no miolo que rola. Um botão desativado sem o motivo ao lado parece defeito.
- **Nenhum clique executa o que a pessoa não mirou:** por 500 ms depois de qualquer mudança debaixo do ponteiro, os botões do rodapé não aceitam clique. O cartão abrir, chegar, sair ou trocar pelo "1/2" trava todos; um botão que libera, troca de rótulo ou de lugar trava só ele, e "Cancelar" continua respondendo durante a prévia. O giro não é mudança. Também não é o botão que a própria pessoa libera ao digitar o nome no teclado; colar pelo menu, soltar texto e correção automática não são digitar. O segundo clique de um duplo, e o botão apertado antes da mudança, também não valem. O teclado não espera; só a tecla Enter presa não repete. Quem cuida disso é o `assistant-click-guard.ts`, para todo cartão; ação nova não cria a própria trava.
- **Aparece** no fim da resposta, também quando ela para, falha ou volta sem texto. Ação recebida não se perde. Enviar uma pergunta só recolhe o cartão.
- **Recolhido:** uma linha com o título, o alvo curto, o estado quando há um e a quantidade quando há várias. Abre como estava, com o nome digitado e a prévia.
- **Executa:** o cartão fica até o servidor responder, sem como cancelar. Se der certo, sai. Se falhar, fica com o motivo e o que ainda dá para fazer.
- **Sai** executado, cancelado ou substituído. Uma resposta nova com outra ação substitui as que a pessoa não decidiu; nunca a que está executando nem a que pode ter sido executada.
- **Na conversa** fica uma linha no lugar em que a ação foi proposta: ação, alvo, desfecho ("concluído", "cancelada", "pode ter sido executada", "substituída por outra proposta") e o resultado. Enquanto a ação espera, nada. Um segredo fica no cartão até a pessoa fechar, porque aparece uma vez só.
- **Digitar o nome** só quando o catálogo pede ou para apagar uma página: não tem volta. Nos outros casos basta o botão.
- **Prévia** é sempre opcional. Só volta a ser exigida depois de uma falha que não se pode repetir às cegas, ou de uma prévia que não deu para ler. Essa dúvida fica na proposta e só sai com uma prévia lida.
- **Texto do assistente ao lado do cartão:** curto. Não repete os dados do cartão nem diz que está propondo.
- **Altura:** até 60% do painel. Só o miolo rola, e o fim dele esmaece quando há mais embaixo. Faltando altura, o miolo encolhe primeiro, até sumir; a parte fixa, os botões e o campo de pergunta ficam. Serve de 1280×720 a 320×568.
- **Falha fora da vista:** a ação que falha atrás de outra, ou com o cartão recolhido, é anunciada. O "1/2" e a linha recolhida mostram um triângulo `destructive` enquanto a pessoa não resolver a falha.
- **Foco e teclado:** o cartão não toma o foco ao aparecer. Esc dentro dele recolhe. Quando sai com o foco dentro, ou a pessoa o cancela, o foco vai para o campo de pergunta.
- **Leitor de tela:** grupo com o nome da ação. O fim da resposta avisa quantas ações há, e a decisão é anunciada com o desfecho.
- **Rolagem:** quem segue o fim é a biblioteca de rolagem (`stickToEnd`). O painel só intervém quando o cartão, o campo ou a janela mudam a altura da conversa: quem estava no fim continua nele, e quem não estava não se move. "Ir para o fim" fica acima do cartão.

### Botão

`button-primary` uma vez por superfície, para a ação principal. O resto é `button-outline` ou `button-ghost`. Ação de linha (renomear, mover, apagar) é `button-ghost` de 28px, só ícone, com tooltip no nome da ação. Ícone 16px.

Botão secundário e gatilho de barra de ferramentas são o mesmo `button-outline`: o "Restaurar" dos backups é o padrão de fundo, borda e hover. Todo gatilho de popover da barra de ferramentas de uma tela (`Colunas`, `Ordenar`, filtros, escopo e relatórios da auditoria, projeto de Minhas sessões — pelo slot `trailing` do `DataGrid`, no grupo da direita antes de Ordenar/Colunas) usa `buttonVariants({ variant: "outline" })` com `font-normal` via `cn` — nunca classe de botão escrita à mão. O filtro de faceta mantém só o `border-dashed` como marca de filtro vazio; fundo, borda e hover continuam os do outline. Exceção: o seletor de escopo compacto do cabeçalho da paleta de busca e o gatilho do cascader de workspace no shell formam um par próprio (`text-xs`, raio `md`, `bg-card`) e não seguem o outline.

### Campo

`input` a 32px. Label em `body-md`. A ajuda do campo é `help-text`, não corpo.

## Do's and Don'ts

- Do ler este arquivo antes de layout novo ou de refatorar uma tela.
- Do usar classe semântica (`bg-primary`, `text-muted-foreground`, `border-hairline`).
- Do manter o header com título de uma linha e descrição `text-xs`.
- Do colocar o breadcrumb na faixa com `border-b`, com o último segmento sem link.
- Do usar `StatStrip` / `StatCell` para número de overview.
- Do usar botão outline no cartão de operação e icon button com tooltip na linha.
- Do usar `buttonVariants({ variant: "outline" })` (+ `font-normal`; `border-dashed` só na faceta) em todo gatilho de barra de ferramentas de tela — nunca classe de botão escrita à mão (exceção: o par paleta/cascader).
- Do abrir `ConfirmDialog` antes de ação irreversível, exceto no assistente: a confirmação fica no cartão de ação.
- Do usar o cartão de ação, acima do campo, para toda ação que o assistente propõe.
- Do quebrar o layout do miolo pelo contêiner `@…/app`, para ele responder ao painel do assistente.
- Don't limitar a altura de uma tabela na tela (`max-h-…`, `calc(100vh - …)`): a regra está em Tabela.
- Don't inventar hex, segunda fonte, ou `text-[…]` fora da escala.
- Don't colocar caminho de página no título do header.
- Don't pôr uma ação do assistente à espera de decisão dentro da conversa ou numa janela modal.
- Don't usar mono fora do CodeMirror da fonte markdown.
- Don't usar `window.alert` / `confirm` / `prompt`.
- Don't tratar este arquivo como licença para redesenhar tela que não é a tarefa.
