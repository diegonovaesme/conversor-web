# ConverteLeve

> **Converta, otimize e formate arquivos sem upload.**

O **ConverteLeve** é uma aplicação web leve e de código aberto que processa documentos, imagens e mídias **100% localmente no navegador**. Seus arquivos nunca são enviados para servidores externos.

## Funcionalidades

O projeto reúne **7 ferramentas** em uma única interface moderna e responsiva:

| Ferramenta | Descrição |
| :--- | :--- |
| **PDF → EPUB** | Converte PDFs com texto selecionável em EPUB 3 com detecção inteligente de capítulos/índice e perfis de leitura para **Kindle / E-ink** ou **Celular / Tablet**. |
| **Reduzir PDF** | Reempacota objetos internos (*object streams*) no modo **sem perda** (mantendo texto selecionável) ou re-renderiza páginas para compactar PDFs escaneados. |
| **Unir PDF** | Combina dois ou mais PDFs com fila interativa, suporte a reordenação (subir/descer) e nome de arquivo personalizado. |
| **ABNT (.docx)** | Aplica normas da **NBR 14724** em arquivos Word (`.docx`): papel A4, margens 3-3-2-2, fonte 12 pt (Times New Roman ou Arial), espaçamento 1,5, recuo de primeira linha e **capa ABNT opcional**. |
| **Imagem** | Converte imagens entre **WebP**, **PNG** e **JPEG** com controle de qualidade via Canvas. |
| **Img → PDF** | Agrupa uma ou várias imagens em um único PDF com opção de ajuste automático à imagem, A4 ou Carta, orientação e margens. |
| **Vídeo → MP3** | Extrai e converte áudio de vídeos e arquivos de áudio (MP4, WebM, MOV, WAV, M4A, OGG) para **MP3** (128, 192 ou 320 kbps) usando `FFmpeg.wasm` *single-thread*. |

## Privacidade

Todo o processamento acontece diretamente na memória do seu dispositivo usando APIs nativas do navegador e bibliotecas *client-side*:

- Nenhum arquivo é enviado para back-end ou armazenado em nuvem.
- Funciona em hospedagem estática (como **GitHub Pages**), sem necessidade de servidor ou banco de dados.

## Tecnologias utilizadas

- **HTML5, CSS3 e JavaScript (ES Modules)**
- **[PDF.js](https://mozilla.github.io/pdf.js/)** — leitura e renderização de PDFs
- **[pdf-lib](https://pdf-lib.js.org/)** — criação, união e otimização de PDFs
- **[JSZip](https://stuk.github.io/jszip/)** — empacotamento de EPUB 3 e manipulação de `.docx`
- **[FFmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm)** — conversão de mídia para MP3 no navegador

## Estrutura do projeto

```text
.
├── index.html   # Interface, estilos e ícones SVG
├── app.js       # Lógica dos 7 módulos de conversão
└── README.md    # Documentação do projeto