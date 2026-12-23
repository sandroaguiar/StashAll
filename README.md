# StashAll

Extensão **não oficial** para baixar vídeos de **qualquer página** e as aulas dos seus **cursos online**, módulo por módulo, para estudar offline. O StashAll baixa na resolução e no formato que você escolher, com nomes e pastas organizados. Funciona no **Firefox** e nos navegadores **Chromium**, no Windows, usando o yt-dlp e o ffmpeg do [Stacher7](https://stacher.io).

O StashAll é derivado do [StashBR](https://github.com/sandroaguiar/StashBR), que por sua vez é um fork do [StacherQuick](https://github.com/WolvePlex463/StacherQuick), de **WolvePlex463**. Não é feito pelos desenvolvedores do Stacher nem pelas plataformas de cursos, e não tem ligação com eles.

## Vídeos nesta página (qualquer site)

Em qualquer página, o popup mostra o quadro **Vídeos nesta página**, com o que o StashAll encontrou:

- **players embutidos** conhecidos: YouTube, Vimeo, Bunny, Panda, Wistia, JW Player, Brightcove, Kaltura, Loom, Dailymotion, Streamable, Vidyard;
- **vídeos da página** (`<video>` com endereço direto);
- **streams e arquivos vistos na rede** da aba: `.m3u8` (HLS), `.mpd` (DASH), `.mp4`, `.webm`…, sem os pedaços dos streams e sem anúncios curtos;
- **a página inteira**, entregue ao yt-dlp, que reconhece mais de mil sites pelo endereço.

Quando o yt-dlp conhece o site (YouTube, Rumble, Odysee, TikTok, Gab, BitChute…), **a página inteira** aparece no topo, marcada como **recomendado**: é o caminho que dá a melhor qualidade e o título certo. Quando ele não reconhece o endereço, a página vai para o fim e o melhor vídeo visto na rede já vem marcado. A lista mostra os 5 itens mais prováveis; prévias, anúncios e repetidos ficam em **Mostrar mais**.

**Plano B:** se a página inteira falhar, o StashAll tenta sozinho os melhores vídeos vistos na rede (e, se um vídeo da rede falhar, tenta a página).

Marque e clique em **Baixar selecionados**. O vídeo vai para a pasta escolhida com o nome da página: `Título [720p].mp4`. Se o vídeo não aparecer, dê play nele e clique em **Procurar de novo**. Se a página usa DRM, o popup avisa: esse vídeo não pode ser baixado.

## YouTube: áudio dublado e legendas

Em vídeos do YouTube, o cartão **Vídeos nesta página** consulta sozinho os idiomas disponíveis (a consulta leva alguns segundos):

- **Idioma do áudio**: vídeos com dublagem têm uma faixa por idioma. Escolha uma e o arquivo sai com o idioma no nome, por exemplo `Título [pt-BR] [360p].mp4`. Sem a faixa pedida, o áudio original é usado.
- **Legenda**: legendas feitas por pessoas e a automática no idioma original, salvas ao lado do vídeo em `.srt`. As automáticas são limpas das repetições da "rolagem".

A última escolha fica lembrada; **Atualizar idiomas e legendas** refaz a consulta.

## Cookies de login (YouTube e vídeos que pedem login)

O YouTube às vezes pede a verificação "confirme que você não é um robô", e alguns vídeos exigem login (restrição de idade, só para membros, privados). Para esses casos, escolha no cartão **Cookies de login** o navegador em que você está logado no site:

- **Firefox** é o que funciona melhor no Windows. Os navegadores Chromium (Brave, Chrome, Edge…) criptografam os cookies, e o yt-dlp muitas vezes não consegue lê-los; nesse caso, feche totalmente esse navegador ou use um **arquivo cookies.txt** exportado do site.
- Os cookies são usados **só quando o vídeo pede login**: o StashAll tenta primeiro sem eles e, se o site pedir, mostra "Precisa de login: tentando de novo com os cookies…" e repete com eles (o resto do lote já segue com eles). Marque **Usar em todos os downloads** para usá-los sempre.
- Quem lê os cookies é o yt-dlp, no seu PC, na hora do download. O StashAll não guarda nem envia os cookies para lugar nenhum.

## Cursos: três tipos de plataforma

O StashAll reconhece três jeitos de as plataformas de curso entregarem as aulas. Cada plataforma atendida tem um leitor próprio em `extension/sites/`, ativado só no endereço dela (veja `content_scripts` no `manifest.json`).

| Tipo | Como a plataforma entrega as aulas | Como o StashAll baixa |
| --- | --- | --- |
| **Curso com vídeos no Bunny Stream** | A página de qualquer aula já traz o curso inteiro num bloco de dados: módulos, aulas e o endereço de cada vídeo. | **Por módulo**: o popup lista todos os módulos com o número de aulas; marque e baixe. Nada precisa ser aberto. |
| **Plataforma Docebo** | O vídeo de cada aula só aparece quando a aula é aberta, e o link expira em algumas horas. | **Curso inteiro** (o StashAll abre as aulas sozinho) ou **por captura** (cada aula que você abre entra na lista). Com legenda. |
| **Área de membros Hubla** (player Cloudflare Stream) | Página de uma só tela: a lista lateral só mostra as aulas do módulo aberto, e o vídeo (HLS com endereço assinado) só aparece quando a aula é aberta. | **Módulo aberto** ou **curso inteiro**: o StashAll clica em cada aula, captura o vídeo e baixa tudo. |

Para atender outra plataforma basta acrescentar um leitor em `extension/sites/`.

O StashAll **não pede usuário nem senha**: ele trabalha dentro do navegador em que você já está logado e só usa o que a página do curso já mostra para você.

## Cursos com vídeos no Bunny Stream (por módulo)

- Abra uma aula de um curso suportado e clique no ícone do StashAll: o popup mostra o **curso e os módulos**, com o número de aulas de cada um.
- Marque os módulos (ou **Marcar todos**) e clique em **Baixar selecionados**.
- As aulas são baixadas uma de cada vez e organizadas assim:

  ```
  Comece Aqui\
    01 - Módulo 01 - Introdução\
      01 - Aula 01 - Sejam Bem Vindos [720p].mp4
      02 - Aula 02 - Crie uma conta na plataforma [720p].mp4
    02 - Módulo 02 - Planejamento\
      …
  ```

- **Resolução** (da melhor disponível até 360p) e **formato** (MP4, MKV, WEBM, AVI) escolhidos no popup.
- **Aula já baixada**: manter a existente (dá para interromper e continuar depois), substituir, ou salvar como cópia `nome (2)`.
- Uma aula com erro não interrompe as outras; no fim, **Tentar as que faltam** baixa só as que falharam.
- Andamento no popup ("Aula 3 de 9 · 42% · título"), cancelar, abrir a pasta, e atualização do yt-dlp com um clique.

Use o StashAll só com cursos que você tem direito de acessar, para estudo pessoal, e respeite os termos de uso de cada plataforma. Vídeos protegidos por DRM não podem ser baixados, e o StashAll não tenta contornar essa proteção.

## Plataformas Docebo (curso inteiro ou captura)

A Docebo só revela o vídeo de uma aula quando ela é aberta. Por isso:

1. Abra o curso e recarregue a página (F5), para o StashAll saber o nome do curso e a ordem das aulas.
2. Abra (dê play em) cada aula que quiser baixar. O popup mostra "Aulas capturadas: 3 de 9".
3. Clique em **Baixar capturadas**. As aulas vão para `Curso\NN - Aula [1080p].mp4`, com a legenda ao lado (`… [1080p].en.vtt`).

**Curso inteiro sozinho:** no popup, **Capturar e baixar o curso inteiro** abre cada aula nesta aba, clica em "Start/Resume training" (é o que faz a página revelar o vídeo), passa para a próxima e, no fim, baixa tudo. Aulas capturadas há menos de 2 horas são reaproveitadas, e o botão **Parar** interrompe. Deixe a aba trabalhando: cada aula leva alguns segundos.

Os links dos vídeos **expiram em algumas horas**: baixe logo depois de capturar. Se um link expirou, abra a aula de novo para recapturá-la. Abrir uma aula registra o início dela no seu progresso do curso, como acontece quando você assiste.

## Área de membros Hubla (módulo aberto ou curso inteiro)

1. Abra uma aula do curso na Hubla (a lista de aulas fica à direita).
2. No popup do StashAll, escolha:
   - **Capturar e baixar o curso inteiro**: o StashAll lê a lista de módulos, abre um de cada vez e percorre todas as aulas; ou
   - **Capturar e baixar o módulo N**: só o módulo que está **expandido** na lista lateral (expanda antes o módulo que quer).
3. O StashAll abre as aulas uma a uma nesta aba (cada aula leva alguns segundos), captura o vídeo de cada uma e, no fim, baixa tudo para `Curso\NN - Módulo\NN - Aula [resolução].mp4`. A **legenda em português** da aula (quando existe) vem ao lado, como `Aula [resolução].pt-br.vtt`.
4. Conteúdos do tipo **Páginas** (documentos em PDF exibidos dentro do site) também são baixados, como `Curso\NN - Módulo\NN - Título.pdf`. Os **anexos de aula** (botão "Baixar" abaixo do vídeo) vão para `Curso\NN - Módulo\Anexos\nome original`, mas só com a opção **Pasta fixa** ligada. Publicações de texto não são baixadas.
5. Aulas capturadas há menos de 2 horas são reaproveitadas, e o botão **Parar** interrompe. Deixe a aba aberta até terminar.
6. Para capturar só um módulo, **abra uma aula dele** (clique na aula): a lista de módulos à direita só aparece dentro da aula, não na listagem do módulo.

Os endereços dos vídeos **expiram em algumas horas**: o download começa logo ao fim da captura. Em cursos grandes, escolha uma resolução menor antes de começar, porque os arquivos são grandes. Abrir as aulas registra o início de cada uma no seu progresso do curso, como acontece quando você assiste.

## Como funciona

1. **Leitores dos sites** (`extension/sites/`):
   - `bunny-course.js`: lê o bloco de dados do curso (`courseData`: módulos → aulas → endereço do vídeo no Bunny) que vem na própria página da aula, sem clicar em nada.
   - `hubla.js`: percorre o módulo aberto (ou todos os módulos) na lista lateral, clica em cada aula e lê, na lista de pedidos que o navegador já fez, o manifesto HLS da aula (casando o código do vídeo com o da miniatura) e o endereço da legenda que a própria página já tem. Para documentos, lê o endereço do arquivo na miniatura da linha.
   - `hubla-capture.js` (roda no contexto da página): só quando a extensão clica no "Baixar" de um anexo, pega os bytes que a própria página já recebeu (e engole o salvamento do navegador, para o arquivo não ir também para Downloads). A extensão os passa ao helper em pedaços. Não faz pedidos próprios e não usa credenciais.
   - `docebo-capture.js` + `docebo.js`: observam as respostas que a página da Docebo já recebe (o curso e o `/play` de cada aula aberta) e guardam o vídeo e a legenda. Não fazem pedidos próprios e não usam credenciais.
2. **Vídeos nesta página**: o fundo da extensão anota as respostas de vídeo que cada aba recebe (`webRequest`, só leitura), e o popup procura vídeos e players na página aberta (`scripting`).
3. **Helper** (`host\host.py`), registrado no Windows como *native messaging host* (`com.stashall.host`): recebe a lista e roda o yt-dlp aula por aula, com `--referer` do site (o player do Bunny só atende pedidos vindos do próprio curso).
4. O yt-dlp usa o extrator do site (BunnyCdn, Vimeo…) ou o genérico, e o ffmpeg junta vídeo e áudio.

## Requisitos

- Windows 10 ou 11.
- **Python 3** com tcl/tk ([python.org](https://www.python.org/downloads/)).
- **[Stacher7](https://stacher.io)** instalado e aberto pelo menos uma vez (é de onde o StashAll usa o yt-dlp e o ffmpeg). Sem ele, o `setup.bat` oferece baixar yt-dlp, ffmpeg e deno para a pasta `tools`.
- **Firefox 142 ou mais novo**, ou um navegador Chromium.

## Instalação

1. Na página da [última Release](https://github.com/sandroaguiar/StashAll/releases/latest), **baixe o código-fonte** (`Source code (zip)`) e **descompacte-o numa pasta fixa**, por exemplo `Documentos\StashAll`.
2. Nessa pasta, dê um duplo clique em **`setup.bat`**. Ele instala o helper para o Firefox e para os navegadores Chromium, só no seu usuário. Basta rodar uma vez por PC (ou de novo se mudar a pasta de lugar).
3. Instale a extensão no navegador:
   - **Firefox**: baixe o `StashAll_x.y.z.xpi` da mesma Release e arraste-o para uma janela do Firefox (versão assinada pela Mozilla). Se já tem uma versão anterior, ele atualiza mantendo as configurações. Na primeira instalação, ative em `about:addons` → StashAll → **Permissões e dados** a opção "Acessar seus dados em todos os sites visitados".
   - **Brave, Chrome ou Edge**: abra a página de extensões (`brave://extensions`, `chrome://extensions` ou `edge://extensions`), ligue o **Modo do desenvolvedor**, clique em **Carregar sem compactação** e escolha a pasta `extension` dentro da pasta do passo 1.
4. Abra uma página com vídeo (recarregue-a se já estava aberta) e clique no ícone azul do StashAll: a bolinha no canto deve ficar **verde**.

Para um teste rápido no Firefox sem o `.xpi`: `about:debugging#/runtime/this-firefox` → **Carregar extensão temporária…** → `extension\manifest.json` (some ao fechar o Firefox).

Mudou a pasta de lugar? Rode o `setup.bat` de novo.

## IDs

| | Valor |
| --- | --- |
| Firefox | `stashall@sandroaguiar.github.io` |
| Chromium | `bkiepdgdonlnbjgpnghmplmgpefckaff` (fixado pela `key` do `manifest.json`) |
| Helper | `com.stashall.host` (`host\com.stashall.host.json` e `host\com.stashall.host.firefox.json`) |

O StashAll e o StashBR têm IDs e helpers próprios e podem ficar instalados juntos.

## Solução de problemas

| Sintoma | O que fazer |
| --- | --- |
| Bolinha vermelha, "Helper inacessível" | Rode o `setup.bat` de novo. |
| "Abra uma aula de um curso…" com a aula aberta | Recarregue a página (F5): a extensão só lê páginas abertas depois de instalada. |
| Docebo: aulas sem número ou "Curso 1234" | Recarregue a página do curso (F5) antes de abrir as aulas. |
| Docebo: erro 403 numa aula capturada | O link expirou: abra a aula de novo e baixe outra vez. |
| Hubla: "algumas aulas não foram capturadas" | O aviso diz quais são. Clique de novo em **Capturar e baixar o curso inteiro** (ou do módulo): as aulas já capturadas são reaproveitadas e só as que faltam são tentadas. |
| YouTube: "verificação anti-robô" ou "exige login" | Em **Cookies de login**, escolha o navegador em que você está logado no YouTube (de preferência o Firefox) e baixe de novo. |
| Erro 403 numa aula | Atualize o yt-dlp pelo popup e use **Tentar as que faltam**. |
| Outro problema | Veja o registro do último lote em `%TEMP%\stashall-last-download.log`. |

## Desinstalar

Rode **`uninstall.bat`**, remova a extensão do navegador e apague a pasta.

## Licença

MIT. Veja [LICENSE](LICENSE).
