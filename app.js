import * as pdfjsLib from "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.269/build/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.269/build/pdf.worker.min.mjs";

const statusEl = document.getElementById("status");

function setStatus(msg, type = "") {
  statusEl.textContent = msg;
  statusEl.className = "status show" + (type ? ` ${type}` : "");
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Alternância de abas
document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`panel-${btn.dataset.tab}`).classList.add("active");
    statusEl.className = "status";
  });
});

// 1) PDF -> EPUB
// 1) PDF -> EPUB (Índice inteligente + layout Kindle / Mobile)
const CHAPTER_REGEX = /^(cap[ií]tulo|parte|se[cç][aã]o|pr[oó]logo|ep[ií]logo|introdu[cç][aã]o|conclus[aã]o|pref[aá]cio|ap[eê]ndice|notas|sum[aá]rio|chapter|part|prologue|epilogue|introduction|conclusion|preface)\b[\s:.\-–—]*.*$/i;
const NUMBERED_HEADING_REGEX = /^(\d{1,2}|[IVXLC]{1,5})[.\-–—)\s]+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][^\n]{2,70}$/;

function isPageNumberOnly(text) {
  return /^\s*[-–—]?\s*\d{1,4}\s*[-–—]?\s*$/.test(text);
}

function buildSmartLinesFromPage(items) {
  // Agrupa fragmentos de texto na mesma linha (eixo Y)
  const lines = [];
  for (const item of items) {
    const str = item.str;
    if (!str || !str.trim()) continue;
    const x = item.transform[4];
    const y = Math.round(item.transform[5]);
    const fontSize = Math.abs(item.transform[3]) || item.height || 12;

    let line = lines.find((l) => Math.abs(l.y - y) <= Math.max(2, fontSize * 0.35));
    if (!line) {
      line = { y, minX: x, parts: [], maxFontSize: fontSize };
      lines.push(line);
    }
    line.parts.push({ x, str });
    if (x < line.minX) line.minX = x;
    if (fontSize > line.maxFontSize) line.maxFontSize = fontSize;
  }

  // Ordena de cima para baixo na página e da esquerda para a direita na linha
  lines.sort((a, b) => b.y - a.y);
  return lines
    .map((l) => {
      l.parts.sort((a, b) => a.x - b.x);
      const text = l.parts.map((p) => p.str).join(" ").replace(/\s+/g, " ").trim();
      return { y: l.y, fontSize: l.maxFontSize, text };
    })
    .filter((l) => l.text.length > 0 && !isPageNumberOnly(l.text));
}

function getMedianFontSize(allLines) {
  const sizes = [];
  for (const line of allLines) {
    // Pondera mais linhas longas (corpo do texto)
    const weight = line.text.length > 40 ? 4 : 1;
    const rounded = Math.round(line.fontSize * 2) / 2;
    for (let i = 0; i < weight; i++) sizes.push(rounded);
  }
  if (!sizes.length) return 12;
  sizes.sort((a, b) => a - b);
  return sizes[Math.floor(sizes.length / 2)];
}

function isHeadingLine(line, medianFont) {
  const t = line.text.trim();
  if (t.length < 2 || t.length > 120) return false;
  if (/[,;]$/.test(t)) return false;

  const isRegexChapter = CHAPTER_REGEX.test(t) && t.length <= 90;
  const isNumbered = NUMBERED_HEADING_REGEX.test(t) && line.fontSize >= medianFont * 1.05;
  const isLargerFont = line.fontSize >= medianFont * 1.25 && t.length <= 85 && !/[.!?]\s+[A-ZÁÉÍÓÚ]/.test(t);

  return isRegexChapter || isNumbered || isLargerFont;
}

function segmentIntoChapters(pagesLines, medianFont, smartToc) {
  const chapters = [];
  let current = null;
  let paragraphBuf = [];

  const flushParagraph = () => {
    if (paragraphBuf.length) {
      const text = paragraphBuf.join(" ").replace(/-\s+/g, "").replace(/\s+/g, " ").trim();
      if (text) {
        if (!current) {
          current = { title: "Início", blocks: [] };
          chapters.push(current);
        }
        current.blocks.push({ type: "p", text });
      }
      paragraphBuf = [];
    }
  };

  for (const pageLines of pagesLines) {
    let prevY = null;
    for (const line of pageLines) {
      const gap = prevY !== null ? Math.abs(prevY - line.y) : 0;

      if (smartToc && isHeadingLine(line, medianFont)) {
        flushParagraph();
        // Evita criar capítulo duplicado seguido quando o título quebra em 2 linhas
        if (current && current.blocks.length === 0 && current.title.length + line.text.length <= 100 && gap <= line.fontSize * 1.8) {
          current.title = `${current.title} — ${line.text}`;
        } else {
          current = { title: line.text, blocks: [] };
          chapters.push(current);
        }
        prevY = line.y;
        continue;
      }

      // Quebra de parágrafo por espaçamento vertical maior ou frase encerrada
      const endsSentence = /[.!?:”"»)]$/.test(paragraphBuf[paragraphBuf.length - 1] || "");
      if (paragraphBuf.length && (gap > medianFont * 1.55 || (gap > medianFont * 1.25 && endsSentence))) {
        flushParagraph();
      }
      paragraphBuf.push(line.text);
      prevY = line.y;
    }
    // Se a última linha da página terminou frase, fecha o parágrafo na virada
    if (paragraphBuf.length && /[.!?:”"»)]$/.test(paragraphBuf[paragraphBuf.length - 1])) {
      flushParagraph();
    }
  }
  flushParagraph();

  // Remove capítulos completamente vazios
  const cleaned = chapters.filter((c) => c.blocks.length > 0);
  if (!cleaned.length) return [];

  // Fallback se o PDF tiver muitos falsos positivos de título (> 150 capítulos)
  if (cleaned.length > 150) {
    const merged = [];
    const chunkSize = Math.ceil(cleaned.length / 20);
    for (let i = 0; i < cleaned.length; i += chunkSize) {
      const slice = cleaned.slice(i, i + chunkSize);
      merged.push({
        title: slice[0].title,
        blocks: slice.flatMap((c) => c.blocks),
      });
    }
    return merged;
  }

  return cleaned;
}

function getEpubCss(profile) {
  const isMobile = profile === "mobile";
  return `/* Layout otimizado para Kindle e dispositivos móveis */
body {
  margin: ${isMobile ? "1.2em 1.1em" : "0.4em 0.6em"};
  line-height: ${isMobile ? "1.65" : "1.45"};
  text-align: ${isMobile ? "left" : "justify"};
  hyphens: auto;
  -webkit-hyphens: auto;
  word-wrap: break-word;
}

p {
  margin: ${isMobile ? "0 0 0.85em 0" : "0 0 0.25em 0"};
  text-indent: ${isMobile ? "0" : "1.25em"};
  orphans: 2;
  widows: 2;
}

p.first {
  text-indent: 0;
}

h1.chapter-title {
  font-size: 1.45em;
  line-height: 1.25;
  text-align: center;
  margin: 1.8em 0 1.2em 0;
  page-break-before: always;
  break-before: page;
  page-break-after: avoid;
  break-after: avoid;
}

.title-page {
  text-align: center;
  margin-top: 25%;
}

.title-page h1 {
  font-size: 1.9em;
  line-height: 1.2;
  margin-bottom: 0.6em;
}

.title-page .author {
  font-size: 1.15em;
  font-style: italic;
  margin-top: 1em;
}

nav#toc ol {
  list-style-type: none;
  padding-left: 0;
  margin: 1em 0;
}

nav#toc li {
  margin: 0.55em 0;
  border-bottom: 1px dotted #999;
  padding-bottom: 0.2em;
}

nav#toc a {
  text-decoration: none;
  color: inherit;
}
`;
}

document.getElementById("btnPdfToEpub").addEventListener("click", async () => {
  const file = document.getElementById("pdfInput").files[0];
  if (!file) return setStatus("Selecione um arquivo PDF primeiro.", "err");

  const title = document.getElementById("epubTitle").value.trim() || file.name.replace(/\.pdf$/i, "");
  const author = document.getElementById("epubAuthor").value.trim() || "Desconhecido";
  const layoutProfile = document.getElementById("epubLayout").value;
  const smartToc = document.getElementById("epubSmartToc").checked;
  const btn = document.getElementById("btnPdfToEpub");

  try {
    btn.disabled = true;
    setStatus("Lendo estrutura do PDF...");
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;

    const pagesLines = [];
    const allLines = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      setStatus(`Analisando página ${i} de ${pdf.numPages}...`);
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const lines = buildSmartLinesFromPage(textContent.items);
      if (lines.length) {
        pagesLines.push(lines);
        allLines.push(...lines);
      }
    }

    if (!allLines.length) {
      throw new Error("Nenhum texto encontrado no PDF (pode ser um PDF escaneado como imagem).");
    }

    const medianFont = getMedianFontSize(allLines);
    const chapters = segmentIntoChapters(pagesLines, medianFont, smartToc);
    if (!chapters.length) {
      throw new Error("Não foi possível segmentar o texto do PDF.");
    }

    setStatus(`Empacotando EPUB 3 (${chapters.length} seção(ões) no índice)...`);
    const zip = new JSZip();
    zip.file("mimetype", "application/epub+zip", { compression: "STORE" });

    zip.folder("META-INF").file(
      "container.xml",
      `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
    );

    const oebps = zip.folder("OEBPS");
    oebps.file("style.css", getEpubCss(layoutProfile));

    // Página de rosto
    oebps.file(
      "titlepage.xhtml",
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="pt-BR">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${escapeXml(title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <div class="title-page">
    <h1>${escapeXml(title)}</h1>
    <p class="author">${escapeXml(author)}</p>
  </div>
</body>
</html>`
    );

    const manifestItems = [
      `<item id="style" href="style.css" media-type="text/css"/>`,
      `<item id="titlepage" href="titlepage.xhtml" media-type="application/xhtml+xml"/>`,
      `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
      `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
    ];
    const spineItems = [
      `<itemref idref="titlepage"/>`,
      `<itemref idref="nav"/>`,
    ];
    const navLiItems = [];
    const ncxPoints = [];

    chapters.forEach((ch, idx) => {
      const id = `ch${idx + 1}`;
      const href = `${id}.xhtml`;
      const bodyHtml = ch.blocks
        .map((b, bIdx) => `<p${bIdx === 0 ? ' class="first"' : ""}>${escapeXml(b.text)}</p>`)
        .join("\n  ");

      oebps.file(
        href,
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="pt-BR">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${escapeXml(ch.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h1 class="chapter-title">${escapeXml(ch.title)}</h1>
  ${bodyHtml}
</body>
</html>`
      );

      manifestItems.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`);
      spineItems.push(`<itemref idref="${id}"/>`);
      navLiItems.push(`      <li><a href="${href}">${escapeXml(ch.title)}</a></li>`);
      ncxPoints.push(`
    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(ch.title)}</text></navLabel>
      <content src="${href}"/>
    </navPoint>`);
    });

    // Índice EPUB 3 (nav.xhtml) - também exibido como Sumário visual no livro
    oebps.file(
      "nav.xhtml",
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="pt-BR">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Sumário</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1 class="chapter-title">Sumário</h1>
    <ol>
${navLiItems.join("\n")}
    </ol>
  </nav>
</body>
</html>`
    );

    const uid = `urn:uuid:${crypto.randomUUID()}`;
    const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

    // Índice EPUB 2 (fallback para leitores antigos)
    oebps.file(
      "toc.ncx",
      `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="${uid}"/></head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>${ncxPoints.join("")}
  </navMap>
</ncx>`
    );

    // Manifesto OPF 3.0
    oebps.file(
      "content.opf",
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>pt-BR</dc:language>
    <dc:identifier id="bookid">${uid}</dc:identifier>
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join("\n    ")}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join("\n    ")}
  </spine>
</package>`
    );

    const blob = await zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" });
    downloadBlob(blob, `${title}.epub`);
    setStatus(`EPUB 3 gerado com ${chapters.length} capítulo(s) no índice (${layoutProfile})!`, "ok");
  } catch (err) {
    setStatus(`Erro: ${err.message}`, "err");
  } finally {
    btn.disabled = false;
  }
});
// 2) Conversor de Imagem (nativo via Canvas)
document.getElementById("btnImgConvert").addEventListener("click", async () => {
  const file = document.getElementById("imgInput").files[0];
  if (!file) return setStatus("Selecione uma imagem primeiro.", "err");

  const mime = document.getElementById("imgFormat").value;
  const quality = Math.min(1, Math.max(0.1, parseFloat(document.getElementById("imgQuality").value) || 0.85));
  const ext = mime.split("/")[1] === "jpeg" ? "jpg" : mime.split("/")[1];

  try {
    setStatus("Convertendo imagem...");
    const img = new Image();
    const url = URL.createObjectURL(file);
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext("2d").drawImage(img, 0, 0);
    URL.revokeObjectURL(url);

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
    const baseName = file.name.replace(/\.[^.]+$/, "");
    downloadBlob(blob, `${baseName}.${ext}`);
    setStatus(`Imagem convertida para ${ext.toUpperCase()}!`, "ok");
  } catch (err) {
    setStatus(`Erro ao converter imagem: ${err.message}`, "err");
  }
});

// 3) Vídeo/Áudio -> MP3 (FFmpeg.wasm sob demanda)
let ffmpegInstance = null;

document.getElementById("btnMediaToMp3").addEventListener("click", async () => {
  const file = document.getElementById("mediaInput").files[0];
  if (!file) return setStatus("Selecione um vídeo ou áudio primeiro.", "err");

  const bitrate = document.getElementById("mp3Bitrate").value;
  const btn = document.getElementById("btnMediaToMp3");

  try {
    btn.disabled = true;
    if (!window.crossOriginIsolated) {
      throw new Error("Aguarde a recarga automática da página (coi-serviceworker) ou abra via HTTPS/localhost.");
    }

    if (!ffmpegInstance) {
      setStatus("Carregando motor FFmpeg.wasm (apenas na primeira vez)...");
      const { FFmpeg } = await import("https://unpkg.com/@ffmpeg/ffmpeg@0.12.10/dist/esm/index.js");
      const { fetchFile, toBlobURL } = await import("https://unpkg.com/@ffmpeg/util@0.12.1/dist/esm/index.js");
      const ffmpeg = new FFmpeg();
      const baseURL = "https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm";
      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, "text/javascript"),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, "application/wasm"),
      });
      ffmpegInstance = { ffmpeg, fetchFile };
    }

    const { ffmpeg, fetchFile } = ffmpegInstance;
    const inputName = "entrada" + (file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : ".mp4");
    const outputName = "saida.mp3";

    setStatus("Preparando arquivo...");
    await ffmpeg.writeFile(inputName, await fetchFile(file));

    setStatus("Convertendo para MP3...");
    await ffmpeg.exec(["-i", inputName, "-vn", "-ab", bitrate, outputName]);

    const data = await ffmpeg.readFile(outputName);
    const blob = new Blob([data.buffer], { type: "audio/mpeg" });
    const baseName = file.name.replace(/\.[^.]+$/, "");
    downloadBlob(blob, `${baseName}.mp3`);

    await ffmpeg.deleteFile(inputName);
    await ffmpeg.deleteFile(outputName);
    setStatus("MP3 gerado e baixado com sucesso!", "ok");
  } catch (err) {
    setStatus(`Erro: ${err.message}`, "err");
  } finally {
    btn.disabled = false;
  }
});
