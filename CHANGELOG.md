# Changelog

Todas as mudanças relevantes do StashAll. O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e as versões seguem o campo `version` do `extension/manifest.json`.

## [0.7.2] - 2026-12-23

### Alterado
- A opção de arquivo repetido agora diz **"Se o arquivo já existir"** ("Manter o existente", "Substituir pelo novo"), em vez de "Se a aula já tiver sido baixada": vale para qualquer vídeo, não só para aulas.

## [0.7.1] - 2026-12-23

### Adicionado
- **Cookies de login**, como no StashBR. Novo cartão no popup para escolher de onde o yt-dlp lê o login: Firefox, Brave, Chrome, Edge, Opera, Vivaldi, Chromium, Whale ou um arquivo `cookies.txt`. Resolve o YouTube pedindo "confirme que você não é um robô" e os vídeos com restrição de idade, só para membros ou privados.
- Os cookies são usados **só quando o site pede login**: o download é tentado sem eles e, se o yt-dlp responder que precisa de login, o popup mostra "Precisa de login: tentando de novo com os cookies…" e repete com eles; o resto do lote já segue com eles. A opção **Usar em todos os downloads** os usa sempre.
- A consulta de idiomas e legendas do YouTube e a consulta prévia (resolução, "Já existia") também usam os cookies quando o site pede login.
- Os cookies ficam no PC: quem os lê é o yt-dlp, na hora do download. O StashAll não guarda nem envia cookies.

## [0.7.0] - 2026-12-17

### Adicionado
- **YouTube: áudio dublado.** Em vídeos que têm várias faixas de áudio (dublagens), o popup consulta os idiomas sozinho e mostra o campo **Idioma do áudio**. O arquivo dublado leva o idioma no nome (`Título [pt-BR] [360p].mp4`), então não substitui o original. Se o vídeo não tiver o idioma escolhido, o áudio original é usado.
- **YouTube: legendas.** O campo **Legenda** lista as legendas feitas por pessoas e a legenda automática no idioma original do vídeo. A escolhida é salva ao lado do vídeo, em `.srt` (`Título [360p].pt-BR.srt`). Se o vídeo já existir na pasta, só a legenda é baixada.
- **Legenda automática limpa.** As legendas automáticas do YouTube repetem cada linha ("rolagem"); o helper as reescreve com uma frase por legenda, sem repetições.
- O popup **lembra a última escolha** de áudio e de legenda, e o botão **Atualizar idiomas e legendas** refaz a consulta.
- Nova ação `audioTracks` no helper, que lê as faixas e legendas do vídeo com o yt-dlp, sem baixar nada.

## [0.6.1] - 2026-12-17

### Adicionado
- **Hubla: anexos das aulas (botão "Baixar") agora são salvos.** Ao capturar uma aula, o StashAll clica no "Baixar" de cada anexo, recolhe o arquivo que a própria página recebe (sem pedidos próprios nem credenciais) e o grava em `Curso\NN - Módulo\Anexos\nome original`, com o nome do arquivo no site. O download do navegador é bloqueado só nesse clique, para o arquivo não ser salvo duas vezes. Vale para o curso inteiro e para o módulo; exige a opção **Pasta fixa**. Um aviso diz quantos anexos foram salvos.

### Corrigido
- **Hubla: a aula que já está aberta não era capturada** quando a lista de pedidos do navegador já tinha perdido o endereço do vídeo (por exemplo, depois de recarregar a página) e a linha da aula ainda não tinha miniatura. O endereço agora também é lido do próprio vídeo da página.
- O popup mostra, por 30 minutos, a linha "Última captura: …" com o resumo do que foi lido e capturado, útil para entender por que uma aula falhou.

## [0.6.0] - 2026-12-17

### Adicionado
- **Hubla: legenda em português baixada junto com o vídeo.** Quando a aula tem transcrição, o arquivo `.vtt` vem ao lado do vídeo (`Aula [resolução].pt-br.vtt`), e os players o carregam sozinhos.
- **Hubla: documentos ("Páginas") agora são baixados.** O StashAll lê o endereço do arquivo na miniatura da linha e o helper o baixa para `Curso\NN - Módulo\NN - Título.pdf`, sem passar pelo yt-dlp. Funciona no curso inteiro e no módulo.

### Corrigido
- Capturas antigas de conteúdos que não eram vídeo, com endereços já vencidos, deixaram de entrar no lote (apareciam como "1 com erro").
- Na listagem de um módulo (sem a lista lateral de módulos), o popup agora diz "Abra uma aula do módulo", em vez de pedir para expandir um módulo que não aparece.

## [0.5.9] - 2026-12-17

### Corrigido
- **Pasta fixa que não mudava no Firefox.** O Firefox fecha o popup assim que a janela "escolher pasta" abre, e o código do popup, que gravava a pasta escolhida, morria junto: ao reabrir o painel, a pasta continuava a antiga e os downloads iam para ela. Agora quem grava a pasta é o fundo da extensão, que continua ativo enquanto a janela está aberta.

### Alterado
- O título da janela de escolha da pasta passou de "Pasta para as aulas" para **"Pasta para download"**, já que nem todo download é de uma aula.

## [0.5.8] - 2026-12-15

### Adicionado
- **Curso inteiro na área de membros Hubla.** O popup ganhou o botão **Capturar e baixar o curso inteiro**. O leitor `sites/hubla.js` lê a lista de módulos (que a própria página só desenha aos poucos, conforme a rolagem), abre um módulo de cada vez, percorre as aulas, captura o vídeo de cada uma e, no fim, baixa tudo em `Curso\NN - Módulo\NN - Aula [resolução].mp4`. Durante a leitura o popup mostra "Lendo a lista de aulas dos módulos…" e depois "Capturando aula X de N". Aulas capturadas há menos de 2 horas são reaproveitadas, o botão **Parar** interrompe, e conteúdos que não são vídeo são ignorados. O botão do **módulo aberto** continua, e baixa só as aulas desse módulo.
- A lista de capturas do popup passou a numerar por módulo e aula (`06.01 · …`) e a mostrar todas as aulas capturadas do curso.

### Corrigido
- O total de conteúdos de um módulo era lido junto com o fim do título quando este terminava em número ("MED 2.0" + "4 conteúdos" virava 04). Agora o total vem do próprio "N conteúdo(s)".
- **Conteúdos que não são vídeo contados como aula.** A Hubla usa o mesmo elemento de duração para tudo: nos vídeos ele mostra "21 min", e nos outros conteúdos o tipo ("Publicação", "Páginas"…). Esses itens eram tratados como vídeo e acabavam em "aulas não capturadas". Agora só entram aulas com vídeo.
- O aviso de aulas não capturadas passou a dizer quais são (por exemplo, `06.03 · Título`).
- Uma aula cuja miniatura ainda não tinha carregado na leitura da lista ficava sem o código do vídeo, e a captura dependia de aceitar qualquer vídeo novo. O código agora é lido no momento do clique.

## [0.5.7] - 2026-12-15

### Adicionado
- **Plataformas de cursos com player Cloudflare Stream (área de membros Hubla), por módulo.** Nessa plataforma a página é de uma só tela: a lista lateral mostra os módulos, e as aulas de um módulo só aparecem quando ele é aberto, sem endereços de vídeo na página. O novo leitor `sites/hubla.js` percorre o **módulo que está aberto**: clica em cada aula, espera o player pedir o manifesto HLS (`…/manifest/video.m3u8`, com endereço assinado que vale por algumas horas), reconhece a aula pelo código do vídeo (o mesmo da miniatura) e guarda a captura. No fim, o StashAll baixa as aulas do módulo em `Curso\NN - Módulo\NN - Aula [resolução].mp4`. O leitor só olha a lista de pedidos que o navegador já fez e o texto da lista lateral: não faz pedidos próprios e não usa credenciais.
- O botão de captura do popup agora pode ter um rótulo próprio por plataforma ("Capturar e baixar o módulo 6 (7 conteúdos)"), e as capturas guardam o módulo, para a pasta do download.

### Observação
- Curso inteiro (todos os módulos de uma vez) nessa plataforma fica para a 0.5.8.

## [0.5.6] - 2026-12-07

### Adicionado
- **Aviso de DRM antes do play.** O StashAll lê o manifesto de cada stream visto na página (DASH `.mpd`, HLS `.m3u8`) e reconhece a criptografia com DRM (Widevine, PlayReady, FairPlay). Os streams protegidos aparecem com a etiqueta vermelha **DRM**, sem caixa para marcar, e não entram no plano B. Se todos os vídeos da página são protegidos e o yt-dlp não tem extrator próprio para o site, o popup avisa "Vídeo com DRM: … não pode ser baixado" e não oferece a página inteira. Antes, o DRM só era notado com o vídeo já tocando, e o download falhava ou gerava um arquivo que não toca. O StashAll só lê o manifesto: não pede licenças nem chaves.

## [0.5.5] - 2026-12-04

### Corrigido
- **Links de compartilhamento do Facebook** (`facebook.com/share/v/…`) apareciam como "não reconhecida": o yt-dlp não conhece esse tipo de endereço. Agora, quando o endereço da aba não é de um site conhecido, o StashAll usa o endereço oficial que a própria página declara (`canonical` / `og:url`, por exemplo `facebook.com/<página>/videos/<id>/`), e a página inteira volta a vir **recomendada**.
- **Download em dobro**: um `<video>` sem endereço (comum em players de streaming, como o do Facebook) virava o item "Vídeo da página" com o endereço da própria página, e a página era baixada duas vezes ("Título - 1" e "Título - 2"). Esses vídeos agora são ignorados, e um mesmo endereço nunca é baixado duas vezes no mesmo lote.
- **Resolução no nome mesmo quando o site não a informa**: num `.mp4` direto ou em alguns formatos do Facebook, o yt-dlp não sabe o tamanho antes de baixar, e o arquivo saía como `Título.mp4`. Agora o helper lê o tamanho do arquivo baixado (com o ffmpeg) e renomeia para `Título [360p].mp4`, respeitando a opção de arquivo repetido.
- **Facebook com 480p ou menos**: os dois arquivos prontos do Facebook ("sd" e "hd") vêm sem o tamanho, e o yt-dlp escolhia o "hd" (720p) mesmo com 360p marcado. Agora, para 480p ou menos, o StashAll pede o "sd" primeiro.
- **Título no Facebook**: quando a aba diz só "Facebook", o nome vem do `og:title` sem os contadores ("32 mil reações · …") e sem o autor, por exemplo `O Que É Prosperidade Pra Você? [720p].mp4`, em vez do nome da página com "Conta verificada" colado.

## [0.5.4] - 2026-12-04

### Alterado
- **Progresso de um vídeo só**: em vez de "Aula 1 de 1 · 37% · título", aparece só "Baixando · 37%" (o título já está na linha de cima). Nos lotes de "Vídeos nesta página" o contador diz "Vídeo 2 de 3", e o resultado "1 baixado"; "Aula" fica para os cursos.
- O leitor de cursos com vídeos no Bunny Stream passou a se chamar `sites/bunny-course.js`, e o README descreve as plataformas pelo tipo (Bunny Stream, Docebo).
- **Nome do site no fim do título**: sai também com "/" (o X mostra `… / X`), mas só quando bate com o endereço da página. Um título como "Aula 3 - Introdução" fica inteiro.

## [0.5.3] - 2026-12-04

### Corrigido
- O contador de notificações que alguns sites põem no título da aba (o YouTube mostra "(10) Título") não vai mais para o nome do arquivo.

## [0.5.2] - 2026-12-04

### Corrigido
- **YouTube aparecia como "não reconhecida" no Firefox.** A verificação do site pode demorar ou falhar (tempo esgotado, rede, pedido de login) e isso era tratado como "o yt-dlp não conhece". Agora:
  - sites conhecidos (YouTube, Vimeo, Rumble, Odysee, BitChute, TikTok, Dailymotion, Twitch, X/Twitter, Instagram, Facebook) são reconhecidos na hora, sem consultar o helper;
  - "não reconhecida" só aparece quando o yt-dlp responde "Unsupported URL"; outras falhas mostram **não verificado**, e a página continua na lista como opção;
  - o tempo da verificação subiu para 60 s, e o resultado da última consulta fica em `%TEMP%\stashall-site-check.log`.

### Alterado
- Descrição da extensão: "Baixe vídeos de qualquer página e as aulas dos seus cursos online…".

## [0.5.1] - 2026-12-04

### Corrigido
- **Nome do arquivo em sites cujo título da aba é só o nome do site** (ex.: shorts do Brighteon, que saíam como `Brighteon [360p].mp4`). Quando o título é genérico, o StashAll usa o título escrito na página, perto do vídeo que está na tela (ou o primeiro `<h1>`, ou o `og:title`): `Israel's Nuclear Threat and Global Chaos, an interview with Jeffrey Prather [360p].mp4`.
- Um stream encontrado no player da página aparece como **HLS** (antes, "M3U8"), igual aos vistos na rede.

## [0.5.0] - 2026-12-04

### Adicionado
- **"A página inteira" recomendada quando o yt-dlp conhece o site.** Ao abrir o popup, o helper pergunta ao yt-dlp qual extrator ele usaria para o endereço da aba (só consulta, nada é baixado; a resposta fica guardada por 6 horas). Site conhecido (YouTube, Rumble, Odysee, TikTok…): a página fica no topo, com a etiqueta **recomendado**, e já vem marcada. Endereço não reconhecido (ex.: shorts do Brighteon): a página vai para o fim e o melhor vídeo visto na rede vem marcado.
- **Plano B automático.** Se "A página inteira" falhar, o helper tenta os dois melhores vídeos vistos na rede; se um único vídeo da rede falhar (link vencido), tenta a página inteira. O progresso mostra "Título (plano B)".

### Alterado
- **Lista mais limpa.** As qualidades de um mesmo stream HLS/DASH viram um item só ("Stream HLS · 3 qualidades"); a lista é ordenada por relevância (players, vídeos da página, arquivos grandes, streams) e mostra os 5 primeiros, com "Mostrar mais" para prévias, anúncios e repetidos.
- O tamanho dos arquivos vem também de pedidos parciais (`content-range`), então mais itens mostram MB/GB.

## [0.4.0] - 2026-12-04

### Adicionado
- **"Vídeos nesta página", em qualquer site.** O popup lista o que encontrou na aba: players embutidos conhecidos (YouTube, Vimeo, Bunny, Panda, Wistia, JW Player, Brightcove, Kaltura, Loom, Dailymotion, Streamable, Vidyard), `<video>` com endereço direto, streams e arquivos de vídeo vistos na rede (`.m3u8`, `.mpd`, `.mp4`, `.webm`…) e a própria página, para o yt-dlp. Marque e baixe; o vídeo sai com o nome da página, direto na pasta escolhida.
- Aviso quando a página usa DRM.
- O fundo da extensão anota as respostas de vídeo de cada aba (`webRequest`, só leitura), sem pedaços de stream (`.ts`, `.m4s`), anúncios curtos ou os pedaços internos do YouTube; a lista fica em `storage.session` e recomeça a cada página nova.

### Alterado
- Permissões: acesso a todos os sites (`<all_urls>`), `webRequest`, `webNavigation` e `scripting`.
- Fora de um curso suportado, o quadro de curso some do popup.

## [0.3.0] - 2026-12-04

### Adicionado
- **Docebo: "Capturar e baixar o curso inteiro".** O StashAll abre as aulas de vídeo do curso uma a uma na aba atual, clica em "Start/Resume training" (o clique que faz a Docebo pedir o vídeo), espera a captura e passa para a próxima; no fim, baixa tudo num lote. Aulas capturadas nas últimas 2 horas são reaproveitadas; PDFs e testes são pulados; **Parar** interrompe. O popup mostra "Capturando aula 3 de 9…".
- O observador da Docebo também guarda o endereço (`slug_name`) e o tipo de cada aula.
- A captura manual (abrir as aulas e clicar em **Baixar capturadas**) continua disponível.

## [0.2.0] - 2026-12-04

### Adicionado
- **Plataformas Docebo no modo captura**: cada aula aberta entra na lista "Aulas capturadas: N de M" do popup, na ordem do curso, com a hora da captura; **Baixar capturadas** baixa todas para `Curso\NN - Aula [1080p].mp4`.
- Observador de páginas Docebo (`sites/docebo-capture.js`, no contexto da página): lê as respostas que a página já recebe (`/learn/v1/courses/<id>`: nome e ordem; `/learn/v1/lo/<id>/play`: vídeo HLS/MP4 e legendas). Sem pedidos próprios e sem credenciais.
- **Legendas**: baixadas ao lado do vídeo com o mesmo nome (`… [1080p].en.vtt`), inclusive nas cópias `(2)`.
- Lotes sem módulos salvam as aulas direto na pasta do curso.

### Alterado
- Sem resolução conhecida, o nome sai sem colchetes, em vez de `[NAp]`.

## [0.1.0] - 2026-12-04

Primeira versão, derivada do [StashBR 3.0.0](https://github.com/sandroaguiar/StashBR) (fork do StacherQuick de WolvePlex463).

### Adicionado
- **Download de cursos por módulo**: o popup mostra o curso aberto na aba, com os módulos e o número de aulas; marque os módulos e clique em **Baixar selecionados**.
- **Leitor de cursos com vídeos no Bunny Stream**: lê a lista completa de módulos e aulas do bloco `courseData` da própria página, sem clicar em nada. Se a página foi trocada sem recarregar, lê de novo a página atual.
- **Download em lote no helper** (ação `batch`): uma aula de cada vez, com `--referer` do site, salvas em `Curso\NN - Módulo\NN - Aula [720p].ext`. Caracteres que o Windows não aceita em nomes de arquivo são trocados (`01/12` vira `01-12`, `:` vira ` -`).
- Antes de baixar cada aula, uma consulta rápida ao yt-dlp (sem baixar) informa a largura, a altura e a extensão do vídeo escolhido. Com isso o nome usa o **lado menor** da imagem (um vídeo vertical de 360×640 sai `[360p]`), e o StashAll confere sozinho se a aula **já foi baixada**: o yt-dlp pula arquivos existentes sem avisar quando usa `--print`, e a aula era contada como baixada.
- Uma aula com erro não interrompe o lote; o resultado lista as aulas com erro, e **Tentar as que faltam** baixa só essas.
- Andamento no popup e no ícone: "Aula 3 de 9 · 42% · título".
- As mensagens do helper são gravadas na ordem em que chegam (antes, uma podia apagar a outra, e o lote ficava em "Aguardando você escolher a pasta…" enquanto baixava).
- Ao recarregar a extensão ou fechar o navegador no meio de um lote, o item aparece como **Interrompido**, com **Tentar de novo**.
- Instalação em português (`setup.bat`), helper `com.stashall.host`, ID `stashall@sandroaguiar.github.io` no Firefox e `bkiepdgdonlnbjgpnghmplmgpefckaff` no Chromium.

### Herdado do StashBR
- Resolução e formato escolhidos no popup (MP4, MKV, WEBM, AVI), opção para aula já baixada (manter, substituir, salvar como cópia), correção de acentos no Windows, atualização do yt-dlp e registro do último download (`%TEMP%\stashall-last-download.log`).
