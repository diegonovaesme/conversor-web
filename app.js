import * as pdfjsLib from "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.269/build/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.269/build/pdf.worker.min.mjs";

// ======================================================
// Utilitários gerais e navegação
// ======================================================
const statusEl = document.getElementById("status");
const metricsEl = document.getElementById("compressMetrics");

function setStatus(msg, type = "") {
  statusEl.textContent = msg;
  statusEl.className = "status show" + (type ? ` ${type}` : "");
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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
    metricsEl.classList.remove("show");
  });
});

// Feedback visual de Drag & Drop e arquivos selecionados
const filePillMap = {
  pdfInput: "pdfFileName",
  compressInput: "compressFileName",
  mergeInput: "mergeFileName",
  abntInput: "abntFileName",
  imgInput: "imgFileName",
  img2pdfInput: "img2pdfFileName",
  wmInput: "wmFileName",
  mediaInput: "mediaFileName",
};

function updateFilePill(inputEl) {
  const pill = document.getElementById(filePillMap[inputEl.id]);
  if (!pill) return;
  const files = inputEl.files;
  if (files && files.length === 1) {
    pill.textContent = `${files[0].name} (${formatBytes(files[0].size)})`;
    pill.classList.add("show");
  } else if (files && files.length > 1) {
    const total = Array.from(files).reduce((sum, f) => sum + f.size, 0);
    pill.textContent = `${files.length} arquivos selecionados (${formatBytes(total)})`;
    pill.classList.add("show");
  } else {
    pill.textContent = "";
    pill.classList.remove("show");
  }
}

document.querySelectorAll(".drop-area").forEach((area) => {
  const input = document.getElementById(area.dataset.input);
  if (!input) return;

  input.addEventListener("change", () => updateFilePill(input));

  ["dragenter", "dragover"].forEach((ev) => {
    area.addEventListener(ev, (e) => {
      e.preventDefault();
      area.classList.add("dragover");
    });
  });

  ["dragleave", "drop"].forEach((ev) => {
    area.addEventListener(ev, () => area.classList.remove("dragover"));
  });

  area.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length) {
      input.files = e.dataTransfer.files;
      updateFilePill(input);
      input.dispatchEvent(new Event("change"));
    }
  });
});

// ======================================================
// 1) PDF -> EPUB (Índice inteligente + layout Kindle / Mobile)
// ======================================================
const CHAPTER_REGEX = /^(cap[ií]tulo|parte|se[cç][aã]o|pr[oó]logo|ep[ií]logo|introdu[cç][aã]o|conclus[aã]o|pref[aá]cio|ap[eê]ndice|notas|sum[aá]rio|chapter|part|prologue|epilogue|introduction|conclusion|preface)\b[\s:.\-–—]*.*$/i;
const NUMBERED_HEADING_REGEX = /^(\d{1,2}|[IVXLC]{1,5})[.\-–—)\s]+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][^\n]{2,70}$/;

function isPageNumberOnly(text) {
  return /^\s*[-–—]?\s*\d{1,4}\s*[-–—]?\s*$/.test(text);
}

function buildSmartLinesFromPage(items) {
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
  if (t.length < 2 || t.length > 120 || /[,;]$/.test(t)) return false;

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
    if (!paragraphBuf.length) return;
    const text = paragraphBuf.join(" ").replace(/-\s+/g, "").replace(/\s+/g, " ").trim();
    if (text) {
      if (!current) {
        current = { title: "Início", blocks: [] };
        chapters.push(current);
      }
      current.blocks.push({ type: "p", text });
    }
    paragraphBuf = [];
  };

  for (const pageLines of pagesLines) {
    let prevY = null;
    for (const line of pageLines) {
      const gap = prevY !== null ? Math.abs(prevY - line.y) : 0;

      if (smartToc && isHeadingLine(line, medianFont)) {
        flushParagraph();
        if (current && current.blocks.length === 0 && current.title.length + line.text.length <= 100 && gap <= line.fontSize * 1.8) {
          current.title = `${current.title} — ${line.text}`;
        } else {
          current = { title: line.text, blocks: [] };
          chapters.push(current);
        }
        prevY = line.y;
        continue;
      }

      const endsSentence = /[.!?:”"»)]$/.test(paragraphBuf[paragraphBuf.length - 1] || "");
      if (paragraphBuf.length && (gap > medianFont * 1.55 || (gap > medianFont * 1.25 && endsSentence))) {
        flushParagraph();
      }
      paragraphBuf.push(line.text);
      prevY = line.y;
    }
    if (paragraphBuf.length && /[.!?:”"»)]$/.test(paragraphBuf[paragraphBuf.length - 1])) {
      flushParagraph();
    }
  }
  flushParagraph();

  const cleaned = chapters.filter((c) => c.blocks.length > 0);
  if (!cleaned.length) return [];

  if (cleaned.length > 150) {
    const merged = [];
    const chunkSize = Math.ceil(cleaned.length / 20);
    for (let i = 0; i < cleaned.length; i += chunkSize) {
      const slice = cleaned.slice(i, i + chunkSize);
      merged.push({ title: slice[0].title, blocks: slice.flatMap((c) => c.blocks) });
    }
    return merged;
  }

  return cleaned;
}

function getEpubCss(profile) {
  const isMobile = profile === "mobile";
  return `body {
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
p.first { text-indent: 0; }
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
.title-page { text-align: center; margin-top: 25%; }
.title-page h1 { font-size: 1.9em; line-height: 1.2; margin-bottom: 0.6em; }
.title-page .author { font-size: 1.15em; font-style: italic; margin-top: 1em; }
nav#toc ol { list-style-type: none; padding-left: 0; margin: 1em 0; }
nav#toc li { margin: 0.55em 0; border-bottom: 1px dotted #999; padding-bottom: 0.2em; }
nav#toc a { text-decoration: none; color: inherit; }`;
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
    const spineItems = [`<itemref idref="titlepage"/>`, `<itemref idref="nav"/>`];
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

// ======================================================
// 2) Reduzir PDF (Sem perda / Escaneados)
// ======================================================
document.getElementById("compressMode").addEventListener("change", (e) => {
  const hint = document.getElementById("compressHint");
  if (e.target.value === "lossless") {
    hint.innerHTML =
      "O modo <strong>Sem perda</strong> reorganiza e comprime os objetos internos do PDF (<em>object streams</em>) mantendo nitidez original, vetores e texto selecionável.";
  } else if (e.target.value === "balanced") {
    hint.innerHTML =
      "Indicado para PDFs escaneados: re-renderiza as páginas em JPEG de boa qualidade (escala 1.5x, qualidade 0.80). <strong>Atenção:</strong> o texto deixa de ser selecionável.";
  } else {
    hint.innerHTML =
      "Compactação máxima para PDFs pesados/escaneados (escala 1.2x, qualidade 0.62). <strong>Atenção:</strong> reduz a nitidez fina e o texto deixa de ser selecionável.";
  }
});

document.getElementById("btnCompressPdf").addEventListener("click", async () => {
  const file = document.getElementById("compressInput").files[0];
  if (!file) return setStatus("Selecione um arquivo PDF primeiro.", "err");

  const mode = document.getElementById("compressMode").value;
  const stripMeta = document.getElementById("stripMeta").checked;
  const btn = document.getElementById("btnCompressPdf");
  metricsEl.classList.remove("show");

  try {
    btn.disabled = true;
    const originalBytes = await file.arrayBuffer();
    const originalSize = originalBytes.byteLength;
    let outBytes;

    if (mode === "lossless") {
      setStatus("Reempacotando estrutura do PDF sem perda de qualidade...");
      const srcDoc = await PDFLib.PDFDocument.load(originalBytes, { ignoreEncryption: false });
      const newDoc = await PDFLib.PDFDocument.create();

      const copiedPages = await newDoc.copyPages(srcDoc, srcDoc.getPageIndices());
      copiedPages.forEach((p) => newDoc.addPage(p));

      if (!stripMeta) {
        if (srcDoc.getTitle()) newDoc.setTitle(srcDoc.getTitle());
        if (srcDoc.getAuthor()) newDoc.setAuthor(srcDoc.getAuthor());
        if (srcDoc.getSubject()) newDoc.setSubject(srcDoc.getSubject());
        if (srcDoc.getKeywords()) newDoc.setKeywords([srcDoc.getKeywords()]);
      } else {
        newDoc.setTitle("");
        newDoc.setAuthor("");
        newDoc.setSubject("");
        newDoc.setKeywords([]);
        newDoc.setProducer("");
        newDoc.setCreator("");
      }

      outBytes = await newDoc.save({ useObjectStreams: true, addDefaultPage: false });
    } else {
      const scale = mode === "balanced" ? 1.5 : 1.2;
      const jpegQuality = mode === "balanced" ? 0.8 : 0.62;

      setStatus("Carregando páginas para otimização de imagens...");
      const pdf = await pdfjsLib.getDocument({ data: originalBytes }).promise;
      const outDoc = await PDFLib.PDFDocument.create();

      for (let i = 1; i <= pdf.numPages; i++) {
        setStatus(`Otimizando página ${i} de ${pdf.numPages}...`);
        const page = await pdf.getPage(i);
        const origViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport }).promise;
        const imgBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", jpegQuality));
        const jpg = await outDoc.embedJpg(await imgBlob.arrayBuffer());

        const newPage = outDoc.addPage([origViewport.width, origViewport.height]);
        newPage.drawImage(jpg, { x: 0, y: 0, width: origViewport.width, height: origViewport.height });
      }

      if (stripMeta) {
        outDoc.setProducer("");
        outDoc.setCreator("");
      }
      outBytes = await outDoc.save({ useObjectStreams: true });
    }

    const finalSize = outBytes.byteLength;
    const savedBytes = originalSize - finalSize;
    const savedPct = ((savedBytes / originalSize) * 100).toFixed(1);

    document.getElementById("metricBefore").textContent = formatBytes(originalSize);
    document.getElementById("metricAfter").textContent = formatBytes(finalSize);
    document.getElementById("metricSaved").textContent =
      savedBytes > 0 ? `-${savedPct}% (${formatBytes(savedBytes)})` : "0% (já otimizado)";
    metricsEl.classList.add("show");

    if (finalSize >= originalSize) {
      setStatus(
        "Este PDF já está otimizado no modo atual e não diminuiu de tamanho. Nenhum download foi feito para evitar aumentar o arquivo.",
        "warn"
      );
      return;
    }

    const baseName = file.name.replace(/\.pdf$/i, "");
    downloadBlob(new Blob([outBytes], { type: "application/pdf" }), `${baseName}-otimizado.pdf`);
    setStatus(`PDF reduzido com sucesso! Economia de ${savedPct}%.`, "ok");
  } catch (err) {
    setStatus(`Erro ao otimizar PDF: ${err.message}`, "err");
  } finally {
    btn.disabled = false;
  }
});

// ======================================================
// 3) Unir PDFs (corrigido e com diagnóstico por arquivo)
// ======================================================
const mergeInput = document.getElementById("mergeInput");
const mergeListEl = document.getElementById("mergeList");
const mergeFilePill = document.getElementById("mergeFileName");
let mergeFiles = [];

function renderMergeList() {
  mergeListEl.innerHTML = "";

  if (!mergeFiles.length) {
    mergeListEl.classList.remove("show");
    if (mergeFilePill) {
      mergeFilePill.textContent = "";
      mergeFilePill.classList.remove("show");
    }
    return;
  }

  const totalSize = mergeFiles.reduce((sum, f) => sum + f.size, 0);
  if (mergeFilePill) {
    mergeFilePill.textContent = `${mergeFiles.length} PDF(s) na fila (${formatBytes(totalSize)})`;
    mergeFilePill.classList.add("show");
  }

  mergeListEl.classList.add("show");
  mergeFiles.forEach((file, idx) => {
    const row = document.createElement("div");
    row.className = "merge-item";
    row.innerHTML = `
      <span>${idx + 1}. ${escapeXml(file.name)} (${formatBytes(file.size)})</span>
      <div class="merge-actions">
        <button type="button" data-act="up" data-idx="${idx}" title="Subir">▲</button>
        <button type="button" data-act="down" data-idx="${idx}" title="Descer">▼</button>
        <button type="button" data-act="del" data-idx="${idx}" title="Remover">✕</button>
      </div>
    `;
    mergeListEl.appendChild(row);
  });
}

mergeInput.addEventListener("change", () => {
  const incoming = Array.from(mergeInput.files || []);
  if (incoming.length) {
    incoming.forEach((file) => {
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
        mergeFiles.push(file);
      }
    });
    renderMergeList();
    // Permite selecionar o mesmo arquivo novamente se precisar
    mergeInput.value = "";
  }
});

mergeListEl.addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const idx = parseInt(btn.dataset.idx, 10);
  const act = btn.dataset.act;
  if (act === "up" && idx > 0) {
    [mergeFiles[idx - 1], mergeFiles[idx]] = [mergeFiles[idx], mergeFiles[idx - 1]];
  } else if (act === "down" && idx < mergeFiles.length - 1) {
    [mergeFiles[idx + 1], mergeFiles[idx]] = [mergeFiles[idx], mergeFiles[idx + 1]];
  } else if (act === "del") {
    mergeFiles.splice(idx, 1);
  }
  renderMergeList();
});

document.getElementById("btnMergePdf").addEventListener("click", async () => {
  if (typeof PDFLib === "undefined") {
    return setStatus("Erro: a biblioteca pdf-lib não carregou. Recarregue a página.", "err");
  }
  if (mergeFiles.length < 2) {
    return setStatus("Selecione pelo menos 2 arquivos PDF para unir.", "err");
  }

  const rawName = document.getElementById("mergeOutName").value.trim();
  const btn = document.getElementById("btnMergePdf");

  try {
    btn.disabled = true;
    const mergedDoc = await PDFLib.PDFDocument.create();

    for (let i = 0; i < mergeFiles.length; i++) {
      const currentFile = mergeFiles[i];
      setStatus(`Adicionando PDF ${i + 1} de ${mergeFiles.length}: ${currentFile.name}...`);
      try {
        const bytes = await currentFile.arrayBuffer();
        const src = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
        const copied = await mergedDoc.copyPages(src, src.getPageIndices());
        copied.forEach((p) => mergedDoc.addPage(p));
      } catch (fileErr) {
        throw new Error(`Falha ao ler "${currentFile.name}" (${fileErr.message}). Pode estar corrompido ou protegido por senha.`);
      }
    }

    setStatus("Gerando PDF unificado...");
    const outBytes = await mergedDoc.save({ useObjectStreams: true });
    const outName = rawName ? rawName.replace(/\.pdf$/i, "") : "documentos-unidos";
    downloadBlob(new Blob([outBytes], { type: "application/pdf" }), `${outName}.pdf`);
    setStatus(`Sucesso! ${mergeFiles.length} PDFs unidos (${mergedDoc.getPageCount()} páginas).`, "ok");
  } catch (err) {
    setStatus(`Erro ao unir PDFs: ${err.message}`, "err");
  } finally {
    btn.disabled = false;
  }
});
// ======================================================
// 4) Formatação ABNT (.docx via JSZip + XML)
// ======================================================
const abntAddCover = document.getElementById("abntAddCover");
const abntCoverFields = document.getElementById("abntCoverFields");
abntAddCover.addEventListener("change", () => {
  abntCoverFields.style.display = abntAddCover.checked ? "block" : "none";
});

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function makeWEl(doc, tag, attrs = {}) {
  const el = doc.createElementNS(W_NS, `w:${tag}`);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttributeNS(W_NS, `w:${k}`, String(v));
  }
  return el;
}

function getOrCreateChild(doc, parent, tag) {
  let child = parent.getElementsByTagNameNS(W_NS, tag)[0];
  if (!child) {
    child = doc.createElementNS(W_NS, `w:${tag}`);
    parent.insertBefore(child, parent.firstChild);
  }
  return child;
}

function buildCoverParagraph(doc, text, fontName, opts = {}) {
  const p = makeWEl(doc, "p");
  const pPr = makeWEl(doc, "pPr");
  pPr.appendChild(makeWEl(doc, "jc", { val: "center" }));
  pPr.appendChild(makeWEl(doc, "spacing", {
    before: opts.before || "0",
    after: opts.after || "120",
    line: "360",
    lineRule: "auto",
  }));
  p.appendChild(pPr);

  const r = makeWEl(doc, "r");
  const rPr = makeWEl(doc, "rPr");
  rPr.appendChild(makeWEl(doc, "rFonts", { ascii: fontName, hAnsi: fontName, cs: fontName }));
  if (opts.bold) rPr.appendChild(makeWEl(doc, "b"));
  rPr.appendChild(makeWEl(doc, "sz", { val: "24" }));
  rPr.appendChild(makeWEl(doc, "szCs", { val: "24" }));
  r.appendChild(rPr);

  const t = makeWEl(doc, "t");
  t.setAttribute("xml:space", "preserve");
  t.textContent = text;
  r.appendChild(t);
  p.appendChild(r);
  return p;
}

function buildPageBreakParagraph(doc) {
  const p = makeWEl(doc, "p");
  const r = makeWEl(doc, "r");
  r.appendChild(makeWEl(doc, "br", { type: "page" }));
  p.appendChild(r);
  return p;
}

document.getElementById("btnFormatAbnt").addEventListener("click", async () => {
  const file = document.getElementById("abntInput").files[0];
  if (!file) return setStatus("Selecione um arquivo .docx primeiro.", "err");

  const fontName = document.getElementById("abntFont").value;
  const indentTwips = document.getElementById("abntIndent").value;
  const addCover = abntAddCover.checked;
  const btn = document.getElementById("btnFormatAbnt");

  try {
    btn.disabled = true;
    setStatus("Lendo documento Word (.docx)...");
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const docEntry = zip.file("word/document.xml");
    if (!docEntry) {
      throw new Error("Arquivo inválido: não é um documento .docx válido.");
    }

    const parser = new DOMParser();
    const serializer = new XMLSerializer();
    const doc = parser.parseFromString(await docEntry.async("string"), "application/xml");
    const body = doc.getElementsByTagNameNS(W_NS, "body")[0];
    if (!body) throw new Error("Não foi possível localizar o corpo do documento.");

    setStatus("Aplicando margens 3-3-2-2, A4, fonte 12 pt e espaçamento 1,5...");

    // A4 (21 x 29,7 cm) e margens ABNT (Sup/Esq 3 cm = 1701, Inf/Dir 2 cm = 1134 twips)
    Array.from(doc.getElementsByTagNameNS(W_NS, "sectPr")).forEach((sectPr) => {
      let pgSz = sectPr.getElementsByTagNameNS(W_NS, "pgSz")[0];
      if (!pgSz) { pgSz = makeWEl(doc, "pgSz"); sectPr.appendChild(pgSz); }
      pgSz.setAttributeNS(W_NS, "w:w", "11906");
      pgSz.setAttributeNS(W_NS, "w:h", "16838");

      let pgMar = sectPr.getElementsByTagNameNS(W_NS, "pgMar")[0];
      if (!pgMar) { pgMar = makeWEl(doc, "pgMar"); sectPr.appendChild(pgMar); }
      pgMar.setAttributeNS(W_NS, "w:top", "1701");
      pgMar.setAttributeNS(W_NS, "w:left", "1701");
      pgMar.setAttributeNS(W_NS, "w:bottom", "1134");
      pgMar.setAttributeNS(W_NS, "w:right", "1134");
    });

    // Parágrafos do corpo
    Array.from(body.getElementsByTagNameNS(W_NS, "p")).forEach((p) => {
      if (!(p.textContent || "").trim()) return;

      const pPr = getOrCreateChild(doc, p, "pPr");
      const pStyle = pPr.getElementsByTagNameNS(W_NS, "pStyle")[0];
      const styleVal = pStyle ? (pStyle.getAttributeNS(W_NS, "val") || pStyle.getAttribute("w:val") || "") : "";
      const isHeading = /heading|t[ií]tulo/i.test(styleVal);

      let spacing = pPr.getElementsByTagNameNS(W_NS, "spacing")[0];
      if (!spacing) { spacing = makeWEl(doc, "spacing"); pPr.appendChild(spacing); }
      spacing.setAttributeNS(W_NS, "w:line", "360");
      spacing.setAttributeNS(W_NS, "w:lineRule", "auto");
      spacing.setAttributeNS(W_NS, "w:before", isHeading ? "240" : "0");
      spacing.setAttributeNS(W_NS, "w:after", isHeading ? "120" : "0");

      let jc = pPr.getElementsByTagNameNS(W_NS, "jc")[0];
      if (!jc) { jc = makeWEl(doc, "jc"); pPr.appendChild(jc); }
      jc.setAttributeNS(W_NS, "w:val", isHeading ? "left" : "both");

      let ind = pPr.getElementsByTagNameNS(W_NS, "ind")[0];
      if (!ind) { ind = makeWEl(doc, "ind"); pPr.appendChild(ind); }
      if (!isHeading && indentTwips !== "0") {
        ind.setAttributeNS(W_NS, "w:firstLine", indentTwips);
      } else {
        ind.removeAttributeNS(W_NS, "firstLine");
      }

      Array.from(p.getElementsByTagNameNS(W_NS, "r")).forEach((r) => {
        const rPr = getOrCreateChild(doc, r, "rPr");
        let rFonts = rPr.getElementsByTagNameNS(W_NS, "rFonts")[0];
        if (!rFonts) { rFonts = makeWEl(doc, "rFonts"); rPr.appendChild(rFonts); }
        rFonts.setAttributeNS(W_NS, "w:ascii", fontName);
        rFonts.setAttributeNS(W_NS, "w:hAnsi", fontName);
        rFonts.setAttributeNS(W_NS, "w:cs", fontName);

        let sz = rPr.getElementsByTagNameNS(W_NS, "sz")[0];
        if (!sz) { sz = makeWEl(doc, "sz"); rPr.appendChild(sz); }
        sz.setAttributeNS(W_NS, "w:val", "24");

        let szCs = rPr.getElementsByTagNameNS(W_NS, "szCs")[0];
        if (!szCs) { szCs = makeWEl(doc, "szCs"); rPr.appendChild(szCs); }
        szCs.setAttributeNS(W_NS, "w:val", "24");
      });
    });

    // Capa ABNT opcional
    if (addCover) {
      const inst = (document.getElementById("abntInst").value.trim() || "INSTITUIÇÃO").toUpperCase();
      const author = (document.getElementById("abntAuthor").value.trim() || "NOME DO AUTOR").toUpperCase();
      const title = (document.getElementById("abntTitle").value.trim() || file.name.replace(/\.docx$/i, "")).toUpperCase();
      const cityYear = document.getElementById("abntCityYear").value.trim() || "CIDADE — 2026";

      const firstChild = body.firstChild;
      [
        buildCoverParagraph(doc, inst, fontName, { bold: true, after: "480" }),
        buildCoverParagraph(doc, author, fontName, { after: "2400" }),
        buildCoverParagraph(doc, title, fontName, { bold: true, after: "3600" }),
        buildCoverParagraph(doc, cityYear, fontName, { before: "1200" }),
        buildPageBreakParagraph(doc),
      ].forEach((node) => body.insertBefore(node, firstChild));
    }

    zip.file("word/document.xml", serializer.serializeToString(doc));
    const blob = await zip.generateAsync({
      type: "blob",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    downloadBlob(blob, `${file.name.replace(/\.docx$/i, "")}-ABNT.docx`);
    setStatus(`Documento formatado nas normas ABNT (${fontName} 12 pt, A4, 3-3-2-2)!`, "ok");
  } catch (err) {
    setStatus(`Erro ao formatar ABNT: ${err.message}`, "err");
  } finally {
    btn.disabled = false;
  }
});

// ======================================================
// 5) Conversor de Imagem (nativo via Canvas)
// ======================================================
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
    downloadBlob(blob, `${file.name.replace(/\.[^.]+$/, "")}.${ext}`);
    setStatus(`Imagem convertida para ${ext.toUpperCase()}!`, "ok");
  } catch (err) {
    setStatus(`Erro ao converter imagem: ${err.message}`, "err");
  }
});

// ======================================================
// 6) Imagem(ns) -> PDF (via pdf-lib)
// ======================================================
async function loadImageAsPdfEmbed(pdfDoc, file) {
  if (file.type === "image/png") {
    return await pdfDoc.embedPng(await file.arrayBuffer());
  }
  if (file.type === "image/jpeg") {
    return await pdfDoc.embedJpg(await file.arrayBuffer());
  }

  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error(`Não foi possível ler a imagem "${file.name}".`));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    return await pdfDoc.embedJpg(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

document.getElementById("btnImgToPdf").addEventListener("click", async () => {
  const files = Array.from(document.getElementById("img2pdfInput").files || []);
  if (!files.length) return setStatus("Selecione pelo menos uma imagem.", "err");

  const pageSize = document.getElementById("pdfPageSize").value;
  const orientation = document.getElementById("pdfOrientation").value;
  const margin = parseFloat(document.getElementById("pdfMargin").value) || 0;
  const rawName = document.getElementById("pdfOutName").value.trim();
  const btn = document.getElementById("btnImgToPdf");

  try {
    btn.disabled = true;
    const pdfDoc = await PDFLib.PDFDocument.create();
    const sizesPt = { a4: [595.28, 841.89], letter: [612, 792] };

    for (let i = 0; i < files.length; i++) {
      setStatus(`Adicionando imagem ${i + 1} de ${files.length}...`);
      const embedded = await loadImageAsPdfEmbed(pdfDoc, files[i]);
      const { width: imgW, height: imgH } = embedded;

      if (pageSize === "fit") {
        const page = pdfDoc.addPage([imgW + margin * 2, imgH + margin * 2]);
        page.drawImage(embedded, { x: margin, y: margin, width: imgW, height: imgH });
      } else {
        let [pageW, pageH] = sizesPt[pageSize];
        if (orientation === "landscape" || (orientation === "auto" && imgW > imgH)) {
          [pageW, pageH] = [pageH, pageW];
        }
        const scale = Math.min(
          Math.max(1, pageW - margin * 2) / imgW,
          Math.max(1, pageH - margin * 2) / imgH
        );
        const drawW = imgW * scale;
        const drawH = imgH * scale;
        const page = pdfDoc.addPage([pageW, pageH]);
        page.drawImage(embedded, {
          x: (pageW - drawW) / 2,
          y: (pageH - drawH) / 2,
          width: drawW,
          height: drawH,
        });
      }
    }

    setStatus("Finalizando PDF...");
    const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
    const baseName = rawName ? rawName.replace(/\.pdf$/i, "") : files[0].name.replace(/\.[^.]+$/, "");
    downloadBlob(new Blob([pdfBytes], { type: "application/pdf" }), `${baseName}.pdf`);
    setStatus(`PDF gerado com ${files.length} página(s)!`, "ok");
  } catch (err) {
    setStatus(`Erro ao gerar PDF: ${err.message}`, "err");
  } finally {
    btn.disabled = false;
  }
});

// ======================================================
// 7) Remover Marca d'água (Imagem e PDF)
// ======================================================
const wmInput = document.getElementById("wmInput");
const wmStage = document.getElementById("wmStage");
const wmCanvas = document.getElementById("wmCanvas");
const wmCtx = wmCanvas.getContext("2d", { willReadFrequently: true });
const wmBrushSize = document.getElementById("wmBrushSize");
const wmBrushVal = document.getElementById("wmBrushVal");

const wmPdfControls = document.getElementById("wmPdfControls");
const wmPdfMode = document.getElementById("wmPdfMode");
const wmThreshold = document.getElementById("wmThreshold");
const wmThresholdVal = document.getElementById("wmThresholdVal");
const wmApplyAllPages = document.getElementById("wmApplyAllPages");
const wmPageIndicator = document.getElementById("wmPageIndicator");

const wmBaseCanvas = document.createElement("canvas");
const wmBaseCtx = wmBaseCanvas.getContext("2d", { willReadFrequently: true });
const wmMaskCanvas = document.createElement("canvas");
const wmMaskCtx = wmMaskCanvas.getContext("2d", { willReadFrequently: true });

let wmHasFile = false;
let wmIsPdf = false;
let wmPdfDoc = null;
let wmPdfPageNum = 1;
let wmDrawing = false;
let wmLastPt = null;
let wmFileNameBase = "arquivo-limpo";

wmBrushSize.addEventListener("input", () => {
  wmBrushVal.textContent = `${wmBrushSize.value}px`;
});

wmThreshold.addEventListener("input", () => {
  wmThresholdVal.textContent = wmThreshold.value;
});

function renderWmPreview() {
  wmCtx.clearRect(0, 0, wmCanvas.width, wmCanvas.height);
  wmCtx.drawImage(wmBaseCanvas, 0, 0);
  wmCtx.save();
  wmCtx.globalAlpha = 0.45;
  wmCtx.drawImage(wmMaskCanvas, 0, 0);
  wmCtx.restore();
}

function getCanvasPoint(e) {
  const rect = wmCanvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * (wmCanvas.width / rect.width),
    y: (e.clientY - rect.top) * (wmCanvas.height / rect.height),
  };
}

function paintMaskStroke(pt) {
  const radius = parseFloat(wmBrushSize.value) / 2;
  wmMaskCtx.strokeStyle = "#ef4444";
  wmMaskCtx.fillStyle = "#ef4444";
  wmMaskCtx.lineCap = "round";
  wmMaskCtx.lineJoin = "round";
  wmMaskCtx.lineWidth = radius * 2;

  if (!wmLastPt) {
    wmMaskCtx.beginPath();
    wmMaskCtx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
    wmMaskCtx.fill();
  } else {
    wmMaskCtx.beginPath();
    wmMaskCtx.moveTo(wmLastPt.x, wmLastPt.y);
    wmMaskCtx.lineTo(pt.x, pt.y);
    wmMaskCtx.stroke();
  }
  wmLastPt = pt;
  renderWmPreview();
}

wmCanvas.addEventListener("pointerdown", (e) => {
  if (!wmHasFile) return;
  wmDrawing = true;
  wmLastPt = null;
  wmCanvas.setPointerCapture(e.pointerId);
  paintMaskStroke(getCanvasPoint(e));
});

wmCanvas.addEventListener("pointermove", (e) => {
  if (!wmDrawing || !wmHasFile) return;
  paintMaskStroke(getCanvasPoint(e));
});

["pointerup", "pointercancel"].forEach((ev) => {
  wmCanvas.addEventListener(ev, () => {
    wmDrawing = false;
    wmLastPt = null;
  });
});

async function renderWmPdfPage(pageNum) {
  const page = await wmPdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale: 1.8 });
  wmCanvas.width = wmBaseCanvas.width = wmMaskCanvas.width = Math.ceil(viewport.width);
  wmCanvas.height = wmBaseCanvas.height = wmMaskCanvas.height = Math.ceil(viewport.height);

  wmBaseCtx.fillStyle = "#ffffff";
  wmBaseCtx.fillRect(0, 0, wmBaseCanvas.width, wmBaseCanvas.height);
  await page.render({ canvasContext: wmBaseCtx, viewport }).promise;

  wmMaskCtx.clearRect(0, 0, wmMaskCanvas.width, wmMaskCanvas.height);
  wmPageIndicator.textContent = `Página ${pageNum} de ${wmPdfDoc.numPages}`;
  renderWmPreview();
}

wmInput.addEventListener("change", async () => {
  const file = wmInput.files[0];
  if (!file) return;
  wmFileNameBase = file.name.replace(/\.[^.]+$/, "");

  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    try {
      setStatus("Carregando PDF...");
      wmIsPdf = true;
      wmPdfDoc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      wmPdfPageNum = 1;
      wmPdfControls.style.display = "block";
      wmHasFile = true;
      wmStage.classList.add("show");
      await renderWmPdfPage(wmPdfPageNum);
      setStatus(`PDF carregado (${wmPdfDoc.numPages} página(s)). Escolha o modo e clique em 'Remover marca d'água'.`, "ok");
    } catch (err) {
      setStatus(`Erro ao carregar PDF: ${err.message}`, "err");
    }
    return;
  }

  // Caso seja imagem
  wmIsPdf = false;
  wmPdfDoc = null;
  wmPdfControls.style.display = "none";
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    URL.revokeObjectURL(url);
    wmCanvas.width = wmBaseCanvas.width = wmMaskCanvas.width = img.naturalWidth;
    wmCanvas.height = wmBaseCanvas.height = wmMaskCanvas.height = img.naturalHeight;
    wmBaseCtx.drawImage(img, 0, 0);
    wmMaskCtx.clearRect(0, 0, wmMaskCanvas.width, wmMaskCanvas.height);
    wmHasFile = true;
    wmStage.classList.add("show");
    renderWmPreview();
    setStatus("Imagem carregada! Pinte sobre a marca d'água e clique em 'Remover marca d'água'.", "ok");
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    setStatus("Não foi possível carregar essa imagem.", "err");
  };
  img.src = url;
});

document.getElementById("btnWmPrevPage").addEventListener("click", async () => {
  if (!wmIsPdf || !wmPdfDoc || wmPdfPageNum <= 1) return;
  wmPdfPageNum--;
  await renderWmPdfPage(wmPdfPageNum);
});

document.getElementById("btnWmNextPage").addEventListener("click", async () => {
  if (!wmIsPdf || !wmPdfDoc || wmPdfPageNum >= wmPdfDoc.numPages) return;
  wmPdfPageNum++;
  await renderWmPdfPage(wmPdfPageNum);
});

document.getElementById("btnWmUndo").addEventListener("click", () => {
  if (!wmHasFile) return;
  wmMaskCtx.clearRect(0, 0, wmMaskCanvas.width, wmMaskCanvas.height);
  renderWmPreview();
  setStatus("Seleção limpa.", "");
});

function applyLightColorRemoval(ctx, width, height, threshold) {
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum >= threshold) {
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function applyMaskInpainting(targetCtx, width, height, maskData) {
  const imgData = targetCtx.getImageData(0, 0, width, height);
  const data = imgData.data;

  const mask = new Uint8Array(width * height);
  let count = 0;
  for (let i = 0; i < width * height; i++) {
    if (maskData[i * 4 + 3] > 20) {
      mask[i] = 1;
      count++;
    }
  }
  if (!count) return false;

  const known = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) known[i] = mask[i] ? 0 : 1;

  let remaining = count;
  const nextKnown = new Uint8Array(known);
  const dx = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy = [-1, -1, -1, 0, 0, 1, 1, 1];

  for (let safety = 0; remaining > 0 && safety < 400; safety++) {
    let filled = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (known[idx]) continue;

        let r = 0, g = 0, b = 0, n = 0;
        for (let k = 0; k < 8; k++) {
          const nx = x + dx[k];
          const ny = y + dy[k];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (known[nIdx]) {
            r += data[nIdx * 4];
            g += data[nIdx * 4 + 1];
            b += data[nIdx * 4 + 2];
            n++;
          }
        }
        if (n > 0) {
          data[idx * 4] = r / n;
          data[idx * 4 + 1] = g / n;
          data[idx * 4 + 2] = b / n;
          data[idx * 4 + 3] = 255;
          nextKnown[idx] = 1;
          filled++;
        }
      }
    }
    if (filled === 0) break;
    known.set(nextKnown);
    remaining -= filled;
  }

  targetCtx.putImageData(imgData, 0, 0);
  return true;
}

document.getElementById("btnWmApply").addEventListener("click", () => {
  if (!wmHasFile) return setStatus("Selecione uma imagem ou PDF primeiro.", "err");

  if (wmIsPdf && wmPdfMode.value === "threshold") {
    const threshold = parseInt(wmThreshold.value, 10);
    applyLightColorRemoval(wmBaseCtx, wmBaseCanvas.width, wmBaseCanvas.height, threshold);
    renderWmPreview();
    setStatus(`Prévia atualizada (filtro ${threshold}). Se estiver bom, clique em 'Baixar arquivo limpo'.`, "ok");
    return;
  }

  setStatus("Reconstruindo área marcada...");
  const maskData = wmMaskCtx.getImageData(0, 0, wmMaskCanvas.width, wmMaskCanvas.height).data;
  const ok = applyMaskInpainting(wmBaseCtx, wmBaseCanvas.width, wmBaseCanvas.height, maskData);
  if (!ok) {
    return setStatus("Pinte sobre a marca d'água antes de clicar em remover.", "warn");
  }
  wmMaskCtx.clearRect(0, 0, wmMaskCanvas.width, wmMaskCanvas.height);
  renderWmPreview();
  setStatus("Área removida! Você pode ajustar mais ou clicar em 'Baixar arquivo limpo'.", "ok");
});

document.getElementById("btnWmDownload").addEventListener("click", async () => {
  if (!wmHasFile) return setStatus("Selecione uma imagem ou PDF primeiro.", "err");

  if (!wmIsPdf) {
    wmBaseCanvas.toBlob((blob) => {
      downloadBlob(blob, `${wmFileNameBase}-sem-marca.png`);
      setStatus("Imagem salva com sucesso!", "ok");
    }, "image/png");
    return;
  }

  // Exportação do PDF limpo
  const btn = document.getElementById("btnWmDownload");
  try {
    btn.disabled = true;
    const outDoc = await PDFLib.PDFDocument.create();
    const threshold = parseInt(wmThreshold.value, 10);
    const mode = wmPdfMode.value;
    const applyAll = wmApplyAllPages.checked;
    const savedMaskData =
      mode === "brush"
        ? wmMaskCtx.getImageData(0, 0, wmMaskCanvas.width, wmMaskCanvas.height).data
        : null;

    const total = wmPdfDoc.numPages;
    for (let i = 1; i <= total; i++) {
      setStatus(`Processando página ${i} de ${total}...`);
      const page = await wmPdfDoc.getPage(i);
      const origVp = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 1.8 });

      const c = document.createElement("canvas");
      c.width = Math.ceil(vp.width);
      c.height = Math.ceil(vp.height);
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      if (applyAll || i === wmPdfPageNum) {
        if (mode === "threshold") {
          applyLightColorRemoval(ctx, c.width, c.height, threshold);
        } else if (savedMaskData && c.width === wmMaskCanvas.width && c.height === wmMaskCanvas.height) {
          applyMaskInpainting(ctx, c.width, c.height, savedMaskData);
        }
      }

      const jpgBlob = await new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.92));
      const jpg = await outDoc.embedJpg(await jpgBlob.arrayBuffer());
      const outPage = outDoc.addPage([origVp.width, origVp.height]);
      outPage.drawImage(jpg, { x: 0, y: 0, width: origVp.width, height: origVp.height });
    }

    const outBytes = await outDoc.save({ useObjectStreams: true });
    downloadBlob(new Blob([outBytes], { type: "application/pdf" }), `${wmFileNameBase}-sem-marca.pdf`);
    setStatus(`PDF limpo gerado com ${total} página(s)!`, "ok");
  } catch (err) {
    setStatus(`Erro ao exportar PDF: ${err.message}`, "err");
  } finally {
    btn.disabled = false;
  }
});

// ======================================================
// 8) Vídeo/Áudio -> MP3 (FFmpeg.wasm single-thread)
// ======================================================
let ffmpegInstance = null;

document.getElementById("btnMediaToMp3").addEventListener("click", async () => {
  const file = document.getElementById("mediaInput").files[0];
  if (!file) return setStatus("Selecione um vídeo ou áudio primeiro.", "err");

  const bitrate = document.getElementById("mp3Bitrate").value;
  const btn = document.getElementById("btnMediaToMp3");

  try {
    btn.disabled = true;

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
    downloadBlob(new Blob([data.buffer], { type: "audio/mpeg" }), `${file.name.replace(/\.[^.]+$/, "")}.mp3`);

    await ffmpeg.deleteFile(inputName);
    await ffmpeg.deleteFile(outputName);
    setStatus("MP3 gerado e baixado com sucesso!", "ok");
  } catch (err) {
    setStatus(`Erro: ${err.message}`, "err");
  } finally {
    btn.disabled = false;
  }
});