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
document.getElementById("btnPdfToEpub").addEventListener("click", async () => {
  const file = document.getElementById("pdfInput").files[0];
  if (!file) return setStatus("Selecione um arquivo PDF primeiro.", "err");

  const title = document.getElementById("epubTitle").value.trim() || file.name.replace(/\.pdf$/i, "");
  const author = document.getElementById("epubAuthor").value.trim() || "Desconhecido";
  const btn = document.getElementById("btnPdfToEpub");

  try {
    btn.disabled = true;
    setStatus("Lendo PDF...");
    const buffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;

    const chapters = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      setStatus(`Extraindo página ${i} de ${pdf.numPages}...`);
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const pageText = textContent.items.map((item) => item.str).join(" ").trim();
      if (pageText) {
        chapters.push({ num: i, text: pageText });
      }
    }

    if (!chapters.length) {
      throw new Error("Nenhum texto encontrado no PDF (pode ser um PDF escaneado como imagem).");
    }

    setStatus("Empacotando arquivo EPUB...");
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
    const manifestItems = [];
    const spineItems = [];
    const navPoints = [];

    chapters.forEach((ch, idx) => {
      const id = `ch${idx + 1}`;
      const href = `${id}.xhtml`;
      const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="pt-BR">
<head><meta charset="utf-8"/><title>Página ${ch.num}</title></head>
<body>
  <h2>Página ${ch.num}</h2>
  <p>${escapeXml(ch.text)}</p>
</body>
</html>`;
      oebps.file(href, xhtml);
      manifestItems.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`);
      spineItems.push(`<itemref idref="${id}"/>`);
      navPoints.push(`
    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>Página ${ch.num}</text></navLabel>
      <content src="${href}"/>
    </navPoint>`);
    });

    const uid = `urn:uuid:${crypto.randomUUID()}`;
    oebps.file(
      "toc.ncx",
      `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="${uid}"/></head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>${navPoints.join("")}
  </navMap>
</ncx>`
    );

    oebps.file(
      "content.opf",
      `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author)}</dc:creator>
    <dc:language>pt-BR</dc:language>
    <dc:identifier id="bookid">${uid}</dc:identifier>
  </metadata>
  <manifest>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    ${manifestItems.join("\n    ")}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join("\n    ")}
  </spine>
</package>`
    );

    const blob = await zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" });
    downloadBlob(blob, `${title}.epub`);
    setStatus("EPUB gerado e baixado com sucesso!", "ok");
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
