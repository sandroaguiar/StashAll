const $ = (s) => document.querySelector(s);
const send = (m) => chrome.runtime.sendMessage(m);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function btn(label, onClick, cls = "small") {
  const b = el("button", cls, label);
  b.addEventListener("click", onClick);
  return b;
}
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

function videoLabel(container, quality) {
  return (container || "mp4").toUpperCase() + (quality && quality !== "best" ? " " + quality + "p" : "");
}
const VIDEO_NOTES = {
  mp4: "H.264 + AAC (toca em qualquer lugar). Se o curso não tiver a resolução escolhida, vem a maior abaixo dela.",
  mkv: "Melhor qualidade, sem conversão. Toca no VLC, mpv, MPC.",
  webm: "VP9 + Opus. Bom para navegadores e VLC.",
  avi: "AVI reconverte cada vídeo com o ffmpeg: é lento e perde um pouco de qualidade. Use só se algum aparelho exigir.",
};

// ---------------- curso nesta aba ----------------
let course = null;

function selectedLessons() {
  if (!course) return [];
  const items = [];
  for (const m of course.modules) {
    if (!document.getElementById("mod-" + m.n)?.checked) continue;
    for (const l of m.lessons)
      items.push({ url: l.url, course: course.course.title, module: m.title, moduleN: m.n, title: l.title, n: l.n });
  }
  return items;
}

function refreshDownloadButton() {
  const n = selectedLessons().length;
  const b = $("#downloadBtn");
  b.disabled = n === 0;
  b.textContent = n ? `Baixar selecionados (${plural(n, "aula", "aulas")})` : "Marque um ou mais módulos";
  const boxes = [...document.querySelectorAll("#modules input")];
  $("#checkAll").checked = boxes.length > 0 && boxes.every((c) => c.checked);
  $("#checkAll").indeterminate = boxes.some((c) => c.checked) && !boxes.every((c) => c.checked);
}

function renderCourse(c) {
  course = c;
  $("#courseBox").hidden = false;
  $("#courseMsg").hidden = true;
  $("#courseSite").textContent = c.site;
  $("#courseTitle").textContent = c.course.title;
  $("#courseTitle").title = c.course.title;
  const ul = $("#modules");
  ul.textContent = "";
  for (const m of c.modules) {
    const li = el("li");
    const lab = el("label");
    const cb = el("input");
    cb.type = "checkbox";
    cb.id = "mod-" + m.n;
    cb.addEventListener("change", refreshDownloadButton);
    const t = el("span", "mt", `${String(m.n).padStart(2, "0")} · ${m.title}`);
    t.title = m.lessons.map((l) => l.title).join("\n");
    lab.append(cb, t, el("span", "cnt", plural(m.lessons.length, "aula", "aulas")));
    li.append(lab);
    ul.append(li);
  }
  refreshDownloadButton();
}

function courseMessage(text) {
  course = null;
  capture = null;
  $("#courseBox").hidden = true;
  $("#captureBox").hidden = true;
  $("#courseMsg").hidden = false;
  $("#courseMsg").textContent = text;
}

async function loadCourse() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return courseMessage("Nenhuma aba ativa.");
  chrome.tabs.sendMessage(tab.id, { type: "stashallGetCourse" }, (res) => {
    if (chrome.runtime.lastError || !res) {
      // Não é um curso conhecido: o quadro de curso some e fica só "Vídeos nesta página".
      $("#courseCard").hidden = true;
      return;
    }
    if (res.error) return courseMessage(res.error);
    if (res.mode === "capture") return renderCapture(res);
    if (!res.modules || !res.modules.length) return courseMessage("Este curso não tem vídeos para baixar.");
    renderCourse(res);
  });
}

$("#checkAll").addEventListener("change", (e) => {
  document.querySelectorAll("#modules input").forEach((c) => (c.checked = e.target.checked));
  refreshDownloadButton();
});

$("#downloadBtn").addEventListener("click", async () => {
  const items = selectedLessons();
  if (!items.length) return;
  const mods = course.modules.filter((m) => document.getElementById("mod-" + m.n)?.checked);
  const title = `${course.course.title} · ` + (mods.length === course.modules.length ? "curso inteiro" : mods.length === 1 ? mods[0].title : plural(mods.length, "módulo", "módulos"));
  $("#downloadBtn").disabled = true;
  await send({ type: "batch", title, items, referer: course.referer });
  document.querySelectorAll("#modules input").forEach((c) => (c.checked = false));
  refreshDownloadButton();
});

// ---------------- aulas capturadas (plataformas Docebo) ----------------
let capture = null; // { site, host, course: {id, title}, total, referer }

function ago(ts) {
  const min = Math.round((Date.now() - ts) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  return `há ${Math.floor(min / 60)} h ${min % 60} min`;
}

async function capturedLessons() {
  if (!capture) return [];
  const { captures = [] } = await chrome.storage.local.get("captures");
  return captures
    .filter((c) => c.host === capture.host && String(c.courseId) === String(capture.course.id))
    .sort((a, b) => (a.moduleN || 0) - (b.moduleN || 0) || (a.n || 999) - (b.n || 999) || a.ts - b.ts);
}

async function showDiag() {
  const el = $("#capDiag");
  if (!el) return;
  const { hublaDiag } = await chrome.storage.local.get("hublaDiag");
  const fresh = hublaDiag && hublaDiag.text && Date.now() - hublaDiag.ts < 30 * 60 * 1000;
  el.hidden = !fresh;
  if (fresh) el.textContent = "Última captura: " + hublaDiag.text;
}

async function renderCapture(res) {
  if (res) capture = res;
  if (!capture) return;
  showDiag();
  course = null;
  $("#courseMsg").hidden = true;
  $("#courseBox").hidden = true;
  $("#captureBox").hidden = false;
  $("#capSite").textContent = capture.site;
  $("#capTitle").textContent = capture.course.title;
  $("#capTitle").title = capture.course.title;
  const list = await capturedLessons();
  $("#capCount").textContent = capture.total
    ? `Aulas capturadas: ${list.length} de ${capture.total}`
    : `Aulas capturadas: ${list.length}` + (list.length || capture.noHint ? "" : " (recarregue a página da aula com F5 antes de abrir as aulas, para o StashAll saber a ordem delas)");
  const ul = $("#captured");
  ul.textContent = "";
  ul.hidden = !list.length;
  for (const c of list) {
    const li = el("li", Date.now() - c.ts > 3 * 3600 * 1000 ? "old" : "");
    li.append(el("span", "mt", `${c.n ? (c.moduleN ? String(c.moduleN).padStart(2, "0") + "." : "") + String(c.n).padStart(2, "0") + " · " : ""}${c.title}`), el("span", "age", ago(c.ts)));
    li.title = c.subtitles && c.subtitles.length ? "Com legenda: " + c.subtitles.map((s) => s.label || s.lang).join(", ") : "";
    ul.append(li);
  }
  const b = $("#capDownload");
  b.disabled = !list.length;
  b.textContent = list.length ? `Baixar capturadas (${plural(list.length, "aula", "aulas")})` : "Abra uma aula para capturá-la";

  // Captura automática do curso inteiro
  const { stashallAuto: st } = await chrome.storage.local.get("stashallAuto");
  const running = st && st.host === capture.host && String(st.courseId) === String(capture.course.id);
  $("#autoRun").hidden = !running;
  $("#autoBox").hidden = !!running;
  if (running) {
    const cur = Math.min(st.index + 1, st.queue.length);
    $("#autoText").textContent = st.phase === "lendo"
      ? "Lendo a lista de aulas dos módulos…"
      : `Capturando aula ${cur} de ${st.queue.length}` + (st.skipped ? ` (${st.skipped} já capturadas)` : "") + "…";
  } else {
    $("#autoStart").disabled = capture.autoDisabled !== undefined ? capture.autoDisabled : !capture.known;
    $("#autoStartAll").hidden = !capture.autoAllLabel;
    $("#autoStartAll").disabled = false;
    if (capture.autoAllLabel) $("#autoStartAll").textContent = capture.autoAllLabel;
    $("#autoStart").textContent = capture.autoLabel || (capture.total ? `Capturar e baixar o curso inteiro (${plural(capture.total, "aula", "aulas")})` : "Capturar e baixar o curso inteiro");
  }
}

async function autoStart(btnId, scope) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
  $(btnId).disabled = true;
  chrome.tabs.sendMessage(tab.id, { type: "stashallAutoStart", scope }, (res) => {
    if (chrome.runtime.lastError || !res) return courseMessage("Não consegui falar com a página. Recarregue-a (F5) e tente de novo.");
    if (res.error) {
      $("#capCount").textContent = res.error;
      $(btnId).disabled = false;
    }
  });
}
$("#autoStart").addEventListener("click", () => autoStart("#autoStart", "module"));
$("#autoStartAll").addEventListener("click", () => autoStart("#autoStartAll", "all"));
$("#autoStop").addEventListener("click", () => chrome.storage.local.remove("stashallAuto"));

$("#capDownload").addEventListener("click", async () => {
  const list = await capturedLessons();
  if (!list.length) return;
  const items = list.map((c, i) => ({
    url: c.url, course: c.course, module: c.module || "", moduleN: c.moduleN || 0, title: c.title, n: c.n || i + 1, subtitles: c.subtitles || [],
    kind: c.kind || "", ext: c.ext || "",
  }));
  $("#capDownload").disabled = true;
  await send({ type: "batch", title: `${capture.course.title} · ${plural(items.length, "aula", "aulas")}`, items, referer: capture.referer });
});
$("#capClear").addEventListener("click", async () => {
  if (!capture) return;
  await send({ type: "clearCaptures", host: capture.host, courseId: capture.course.id });
});

// ---------------- vídeos nesta página (qualquer site) ----------------
const PLAYERS = [
  [/youtube(-nocookie)?\.com\/embed\/|youtube\.com\/watch|youtu\.be\//i, "YouTube"],
  [/player\.vimeo\.com\/video\/|vimeo\.com\/\d+/i, "Vimeo"],
  [/iframe\.mediadelivery\.net\/embed\//i, "Bunny"],
  [/player(-vz-[\w-]+)?\.tv\.pandavideo\.com\.br|pandavideo/i, "Panda"],
  [/fast\.wistia\.(net|com)|wistia\.com\/medias/i, "Wistia"],
  [/jwplayer|jwplatform|cdn\.jwplayer/i, "JW Player"],
  [/players\.brightcove\.net/i, "Brightcove"],
  [/kaltura\.com/i, "Kaltura"],
  [/loom\.com\/(embed|share)/i, "Loom"],
  [/dailymotion\.com\/(embed|video)|dai\.ly/i, "Dailymotion"],
  [/streamable\.com/i, "Streamable"],
  [/vidyard\.com/i, "Vidyard"],
];
// Sites com extrator próprio no yt-dlp (o nome é só para a mensagem do popup).
const KNOWN_SITES = [
  [/^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i, "Youtube"],
  [/^https?:\/\/([\w-]+\.)*vimeo\.com\//i, "Vimeo"],
  [/^https?:\/\/([\w-]+\.)*rumble\.com\//i, "Rumble"],
  [/^https?:\/\/([\w-]+\.)*odysee\.com\//i, "LBRY"],
  [/^https?:\/\/([\w-]+\.)*bitchute\.com\//i, "BitChute"],
  [/^https?:\/\/([\w-]+\.)*tiktok\.com\//i, "TikTok"],
  [/^https?:\/\/([\w-]+\.)*dailymotion\.com\//i, "Dailymotion"],
  [/^https?:\/\/([\w-]+\.)*twitch\.tv\//i, "Twitch"],
  [/^https?:\/\/([\w-]+\.)*(twitter|x)\.com\/[^/]+\/status\//i, "Twitter"],
  [/^https?:\/\/([\w-]+\.)*instagram\.com\/(p|reel|tv)\//i, "Instagram"],
  [/^https?:\/\/([\w-]+\.)*facebook\.com\/.*(videos?|watch|reel)/i, "Facebook"],
];
let pageInfo = null; // { tabId, url, title, items: [{url, kind, label, size, score}], site, showAll }
const MAIN_LIMIT = 5; // quantos vídeos aparecem antes de "Mostrar mais"

// Roda DENTRO da página: vídeos, players embutidos e sinal de DRM.
function scanPage() {
  const abs = (u) => { try { return new URL(u, location.href).href; } catch (_) { return ""; } };
  const vids = [];
  document.querySelectorAll("video, video source, audio").forEach((v) => {
    const u = v.currentSrc || v.src || v.getAttribute("src") || "";
    // Sem endereço (ou blob: de um player em streaming) não há o que baixar daqui: um src vazio
    // viraria o endereço da própria página e duplicaria "A página inteira".
    if (!u || abs(u) === location.href) return;
    if (/^https?:/i.test(abs(u))) vids.push(abs(u));
  });
  const frames = [...document.querySelectorAll("iframe")].map((f) => abs(f.src || f.getAttribute("data-src") || "")).filter((u) => /^https?:/i.test(u));
  const drm = [...document.querySelectorAll("video")].some((v) => !!v.mediaKeys);
  // Nome do vídeo escrito na página (para sites cujo título da aba é só o nome do site):
  // o título mais perto do vídeo que está na tela; senão o primeiro <h1>; senão o og:title.
  const clean = (t) => (t || "").replace(/\s+/g, " ").trim();
  const box = (e) => e.getBoundingClientRect();
  const shown = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  const main = [...document.querySelectorAll("video")].map((v) => [v, box(v)]).filter(([, r]) => shown(r))
    .sort((a, b) => (a[0].paused - b[0].paused) || b[1].width * b[1].height - a[1].width * a[1].height)[0];
  const heads = [...document.querySelectorAll("h1, h2, h3")].map((h) => [clean((h.innerText || h.textContent || "").split("\n")[0]), box(h)])
    .filter(([t]) => t.length >= 6 && t.length <= 200);
  let heading = "";
  if (main) {
    const c = [main[1].x + main[1].width / 2, main[1].y + main[1].height / 2];
    const near = heads.filter(([, r]) => shown(r))
      .map(([t, r]) => [t, Math.hypot(r.x + r.width / 2 - c[0], r.y + r.height / 2 - c[1])]).sort((a, b) => a[1] - b[1])[0];
    if (near) heading = near[0];
  }
  if (!heading && heads.length) heading = heads[0][0];
  // og:title às vezes junta contadores e o autor ("32 mil reações · 776 compartilhamentos | Legenda… | Autor"):
  // fica o trecho mais longo que não é contador, só a primeira linha.
  const ogRaw = (document.querySelector('meta[property="og:title"]') || {}).content || "";
  const og = clean(ogRaw.split(/\s+\|\s+/).filter((p) => !/^[\d.,\s]+\S*\s+\S+(\s+·\s+[\d.,\s]+\S*\s+\S+)*$/.test(clean(p)))
    .map((p) => p.trim().split("\n")[0]).sort((a, b) => b.length - a.length)[0] || "").slice(0, 120);
  // Endereço "oficial" do vídeo que a página declara. Links de compartilhamento (Facebook
  // /share/v/…) não são reconhecidos pelo yt-dlp, mas a página costuma apontar o endereço real.
  const alt = [(document.querySelector('link[rel="canonical"]') || {}).href, (document.querySelector('meta[property="og:url"]') || {}).content]
    .map((u) => abs(u || "")).filter((u) => /^https?:/i.test(u));
  return { url: location.href, title: document.title || "", heading, og, alt, vids, frames, drm };
}

// Roda DENTRO da página (assim o pedido sai como o do próprio player): lê o manifesto de cada
// stream e diz se ele é criptografado com DRM (Widevine, PlayReady, FairPlay…). Só lê o
// manifesto; não toca em licenças nem chaves. true = DRM, false = livre, null = não deu para ler.
async function checkStreamsDrm(urls) {
  const get = async (u) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 6000);
    try { const r = await fetch(u, { signal: ctl.signal }); return r.ok ? (await r.text()).slice(0, 400000) : null; }
    catch (_) { return null; } finally { clearTimeout(t); }
  };
  const hlsDrm = (t) => /#EXT-X-(SESSION-)?KEY:[^\n]*(METHOD=SAMPLE-AES|KEYFORMAT="(urn:uuid|com\.apple\.streamingkeydelivery|com\.microsoft))/i.test(t);
  const out = [];
  for (const u of urls) {
    const t = await get(u);
    if (t == null) { out.push(null); continue; }
    if (/<MPD[\s>]/i.test(t)) { out.push(/<ContentProtection\b/i.test(t)); continue; }
    if (/^#EXTM3U/.test(t.trim())) {
      if (hlsDrm(t)) { out.push(true); continue; }
      // Lista "mestra": as chaves ficam nas listas de cada qualidade; olha a primeira.
      const v = (t.match(/#EXT-X-STREAM-INF[^\n]*\n([^#\s][^\n]*)/) || [])[1];
      if (v) { const t2 = await get(new URL(v.trim(), u).href); out.push(t2 == null ? null : hlsDrm(t2)); continue; }
      out.push(false);
      continue;
    }
    out.push(null);
  }
  return out;
}

// Tira do fim do título o nome do site (" - YouTube", " / X", " | Rumble"), mas só quando
// ele bate com o endereço da página: "Aula 3 - Introdução" fica inteiro.
function stripSiteName(title, url) {
  const m = (title || "").match(/^(.*\S)\s+[-|–—/•·]\s+([^-|–—/•·]{1,40})$/);
  if (!m) return title;
  const norm = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  const host = hostOf(url).split(".");
  const brand = norm(host.length > 1 ? host[host.length - 2] : host[0]);
  const tail = norm(m[2]);
  const same = tail === brand || (tail.length >= 3 && (tail.startsWith(brand) || brand.startsWith(tail)));
  return same ? m[1].trim() : title;
}

// O título da aba diz só o nome do site ("Brighteon", "Gab", "Explorar")?
function genericTitle(title, url) {
  const t = (title || "").toLowerCase().replace(/[^a-z0-9à-ú]+/g, "");
  if (t.length < 4) return true;
  const host = hostOf(url).split(".");
  const brand = (host.length > 1 ? host[host.length - 2] : host[0]).replace(/[^a-z0-9]/g, "");
  return t === brand || /^(explorar|explore|home|início|inicio|shorts|watch|video|vídeo)$/.test(t);
}

function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch (_) { return ""; }
}
function mb(size) {
  return size >= 1073741824 ? (size / 1073741824).toFixed(1).replace(".", ",") + " GB" : Math.max(1, Math.round(size / 1048576)) + " MB";
}
// Pasta do endereço no servidor: as várias qualidades de um mesmo stream (master + variantes)
// costumam morar juntas, então viram um item só.
function streamGroup(u) {
  try { const x = new URL(u); return x.host + x.pathname.replace(/\/[^/]*$/, ""); } catch (_) { return u; }
}

async function loadPageVideos() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const msg = $("#pageMsg");
  if (!tab || !/^https?:/i.test(tab.url || "")) {
    msg.textContent = "Abra uma página da web para procurar vídeos nela.";
    return;
  }
  let scan = null;
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: scanPage });
    scan = res && res.result;
  } catch (_) {}
  const net = (await send({ type: "pageMedia", tabId: tab.id })) || [];
  const items = [];
  const seen = new Set();
  const groups = new Map();
  const add = (it) => {
    const k = it.url.split("#")[0];
    if (!it.url || seen.has(k)) return;
    seen.add(k);
    items.push(it);
  };
  const pageUrl = (scan && scan.url) || tab.url;
  // "(10) Vídeo - YouTube": tira o contador de notificações do começo e o nome do site do fim.
  let title = ((scan && scan.title) || tab.title || "").replace(/^\s*\(\d+\+?\)\s*/, "").trim();
  title = stripSiteName(title, pageUrl);
  if (genericTitle(title, pageUrl) && scan) {
    const alt = [scan.og, scan.heading].find((t) => t && !genericTitle(t, pageUrl));
    if (alt) title = alt;
  }
  title = title || hostOf(pageUrl);
  if (scan) {
    for (const f of scan.frames) {
      const p = PLAYERS.find(([re]) => re.test(f));
      if (p) add({ url: f, kind: p[1], label: "Player " + p[1], score: 90 });
    }
    for (const v of scan.vids) {
      const ext = (v.match(/\.(\w{2,4})(\?|$)/) || [, "vídeo"])[1].toUpperCase();
      add({ url: v, kind: ext === "M3U8" ? "HLS" : ext === "MPD" ? "DASH" : ext, label: "Vídeo da página", score: 80 });
    }
  }
  for (const m of net) {
    if (m.kind === "HLS" || m.kind === "DASH") {
      const g = streamGroup(m.url);
      if (groups.has(g)) { groups.get(g).variants++; continue; } // outra qualidade do mesmo stream
      const it = { url: m.url, kind: m.kind, label: "Stream " + m.kind, score: 60, variants: 1 };
      groups.set(g, it);
      add(it);
    } else {
      const size = m.size || 0;
      // Arquivo grande = provavelmente o vídeo principal; pequeno = prévia ou anúncio.
      const score = size >= 20 * 1048576 ? 70 : size >= 3 * 1048576 ? 50 : size ? 10 : 30;
      add({ url: m.url, kind: m.kind, label: "Arquivo " + m.kind + (size ? " · " + mb(size) : ""), size, score });
    }
  }
  for (const it of items) if (it.variants > 1) it.label += ` · ${it.variants} qualidades`;
  items.sort((a, b) => b.score - a.score || (b.size || 0) - (a.size || 0));
  // A própria página: o yt-dlp reconhece mais de mil sites pelo endereço. Fica no topo até
  // sabermos se ele conhece este site.
  // Se o endereço da aba não é de um site conhecido mas a página declara um que é, a página
  // inteira vai para o yt-dlp pelo endereço declarado.
  const knownSite = (u) => KNOWN_SITES.find(([re]) => re.test(u));
  const dlUrl = knownSite(pageUrl) || !scan ? pageUrl : (scan.alt || []).find((u) => u !== pageUrl && knownSite(u)) || pageUrl;
  for (let i = items.length - 1; i >= 0; i--) if (items[i].url === dlUrl || items[i].url === pageUrl) items.splice(i, 1);
  const page = { url: dlUrl, kind: "PÁGINA", label: "A página inteira (pelo yt-dlp)", score: 100, page: true };
  pageInfo = { tabId: tab.id, url: pageUrl, dlUrl, title, items: [page, ...items], drm: scan && scan.drm, site: "checking", showAll: false, touched: false };
  renderPageVideos();
  // Streams (HLS/DASH): confere no manifesto se há DRM, em paralelo com a verificação do site.
  const streams = items.filter((i) => /^(HLS|DASH|M3U8|MPD)$/.test(i.kind) || /\.(m3u8|mpd)(\?|$)/i.test(i.url)).slice(0, 6);
  const drmCheck = streams.length
    ? chrome.scripting.executeScript({ target: { tabId: tab.id }, func: checkStreamsDrm, args: [streams.map((i) => i.url)] })
        .then(([res]) => {
          if (!pageInfo || pageInfo.url !== pageUrl) return;
          (res && res.result || []).forEach((v, k) => { if (v) streams[k].drm = true; });
          // Todo vídeo visto na página é protegido e o yt-dlp não tem extrator próprio para o
          // site: a página inteira também é (o yt-dlp acharia o mesmo stream).
          const free = pageInfo.items.filter((i) => !i.page && !i.drm && i.score >= 50);
          if (streams.some((i) => i.drm) && !free.length && pageInfo.site !== "known") pageInfo.drm = true;
          renderPageVideos();
        }).catch(() => {})
    : null;
  // Sites que o yt-dlp sabidamente conhece: resposta na hora, sem perguntar ao helper.
  const fast = knownSite(dlUrl);
  const r = fast ? { extractor: fast[1] } : await send({ type: "siteCheck", url: dlUrl });
  if (!pageInfo || pageInfo.url !== pageUrl) return;
  const ex = (r && r.extractor) || "";
  // Erro na verificação (tempo esgotado, rede, login) não quer dizer "não conhece".
  pageInfo.site = ex ? (/^generic$/i.test(ex) ? "generic" : "known") : r && r.error ? "unverified" : "unknown";
  pageInfo.extractor = ex;
  if (pageInfo.site === "unverified") {
    // Na dúvida, a página fica logo abaixo do melhor vídeo visto na rede (ou no topo, se não houver).
    const rest = pageInfo.items.filter((i) => !i.page);
    const k = rest.findIndex((i) => i.score < 50);
    const at = rest.some((i) => i.score >= 50) ? (k < 0 ? rest.length : k) : 0;
    rest.splice(at, 0, page);
    pageInfo.items = rest;
  } else if (pageInfo.site !== "known") {
    // Sem extrator próprio: a página vai para o fim, e os vídeos vistos na rede sobem.
    pageInfo.items = [...pageInfo.items.filter((i) => !i.page), page];
  }
  renderPageVideos();
  if (drmCheck) {
    await drmCheck;
    // O site só foi classificado agora: refaz a conta "tudo protegido" com essa informação.
    const free = pageInfo.items.filter((i) => !i.page && !i.drm && i.score >= 50);
    if (pageInfo.items.some((i) => i.drm) && !free.length && pageInfo.site !== "known") { pageInfo.drm = true; renderPageVideos(); }
  }
}

function pageTagFor(it) {
  if (it.drm || (it.page && pageInfo && pageInfo.drm)) return ["DRM", "tag bad"];
  if (!it.page || !pageInfo) return null;
  if (pageInfo.site === "checking") return ["verificando…", "tag"];
  if (pageInfo.site === "known") return ["recomendado", "tag ok"];
  if (pageInfo.site === "generic") return ["talvez", "tag"];
  if (pageInfo.site === "unverified") return ["não verificado", "tag"];
  return ["não reconhecida", "tag bad"];
}

function renderPageVideos() {
  const ul = $("#pageList");
  ul.textContent = "";
  const all = pageInfo ? pageInfo.items : [];
  const found = all.filter((i) => !i.page).length;
  const checked = new Set(pageInfo ? pageInfo.checked || [] : []);
  // Marca sozinho o melhor candidato enquanto você ainda não mexeu na lista.
  if (pageInfo && !pageInfo.touched && pageInfo.site !== "checking") {
    checked.clear();
    const ok = (i) => !i.drm && !(i.page && pageInfo.drm);
    const best = pageInfo.site === "known" ? all.find((i) => i.page) : all.find((i) => !i.page && i.score >= 50 && ok(i)) || (pageInfo.site !== "unknown" && !pageInfo.drm ? all.find((i) => i.page) : null);
    if (best) checked.add(best.url);
    pageInfo.checked = [...checked];
  }
  $("#pageMsg").className = "note" + (pageInfo && pageInfo.drm ? " err" : "");
  let text = "";
  if (pageInfo && pageInfo.drm) text = "Vídeo com DRM: esta página protege o vídeo com criptografia (Widevine/PlayReady), e ele não pode ser baixado. Se a plataforma tiver um app com download para assistir offline, use-o.";
  else if (pageInfo) {
    text = found ? `${plural(found, "vídeo encontrado", "vídeos encontrados")} em ${hostOf(pageInfo.url)}.` : "Nenhum vídeo visto na rede ainda.";
    if (pageInfo.site === "known") text += ` O yt-dlp conhece este site (${pageInfo.extractor}).`;
    else if (pageInfo.site === "unknown") text += " O yt-dlp não reconhece este endereço: use um vídeo da lista.";
    else if (pageInfo.site === "unverified") text += " Não deu para confirmar se o yt-dlp conhece este site; a página inteira pode funcionar.";
    if (pageInfo.items.some((i) => i.drm)) text += " Os marcados com DRM são protegidos e não podem ser baixados.";
  }
  $("#pageMsg").textContent = text;
  const visible = pageInfo && !pageInfo.showAll ? all.slice(0, MAIN_LIMIT + 1) : all;
  ul.hidden = !all.length;
  visible.forEach((it) => {
    const li = el("li");
    const lab = el("label");
    const cb = el("input");
    cb.type = "checkbox";
    cb.dataset.url = it.url;
    const locked = it.drm || (it.page && pageInfo.drm);
    cb.checked = checked.has(it.url) && !locked;
    cb.disabled = locked;
    cb.addEventListener("change", () => {
      pageInfo.touched = true;
      const s = new Set(pageInfo.checked || []);
      cb.checked ? s.add(it.url) : s.delete(it.url);
      pageInfo.checked = [...s];
      refreshPageButton();
    });
    const t = el("span", "mt", it.label);
    t.title = it.url;
    lab.append(cb, el("span", "kind", it.kind), t);
    const tag = pageTagFor(it);
    if (tag) lab.append(el("span", tag[1], tag[0]));
    else lab.append(el("span", "host", hostOf(it.url)));
    li.append(lab);
    ul.append(li);
  });
  const more = all.length - visible.length;
  if (more > 0) {
    const li = el("li", "more");
    li.append(btn(`Mostrar mais ${plural(more, "item", "itens")} (prévias, anúncios, repetidos)`, () => { pageInfo.showAll = true; renderPageVideos(); }, "link"));
    ul.append(li);
  }
  $("#pageDownload").hidden = !all.length;
  renderAudioRow();
  refreshPageButton();
}

// ---------- idioma do áudio (vídeos do YouTube com dublagem) ----------
const isYouTube = (u) => /^https?:\/\/([a-z0-9-]+\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(u || "");
const audioUrl = () => (pageInfo && (pageInfo.dlUrl || pageInfo.url)) || "";

function renderAudioRow() {
  const yt = isYouTube(audioUrl());
  $("#audioRow").hidden = !yt;
  // Consulta sozinho, uma vez por vídeo aberto (o helper guarda a resposta por 30 min).
  if (yt && pageInfo && !pageInfo.audioScanned) {
    pageInfo.audioScanned = true;
    scanAudio();
  }
}

async function scanAudio() {
  const u = audioUrl();
  if (!u) return;
  const note = $("#audioNote");
  note.className = "note";
  note.textContent = "Consultando as faixas de áudio… (leva alguns segundos)";
  $("#audioScan").disabled = true;
  const r = await send({ type: "audioTracks", url: u });
  $("#audioScan").disabled = false;
  if (audioUrl() !== u) return;
  if (!r || r.error || r.type === "error") {
    note.className = "note err";
    note.textContent = "Não consegui consultar as faixas: " + ((r && r.error) || "sem resposta do helper") + ".";
    return;
  }
  const sel = $("#audioLang");
  sel.innerHTML = "";
  const orig = r.tracks.find((t) => t.original);
  const first = document.createElement("option");
  first.value = "";
  first.textContent = orig ? `Original (${orig.label})` : "Original";
  sel.append(first);
  r.tracks.filter((t) => !t.original).forEach((t) => {
    const o = document.createElement("option");
    o.value = t.lang;
    o.textContent = t.label + (t.dubbed ? " · dublado" : "");
    sel.append(o);
  });
  const ss = $("#subLang");
  ss.innerHTML = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "Nenhuma";
  ss.append(none);
  (r.subs || []).forEach((t) => {
    const o = document.createElement("option");
    o.value = (t.auto ? "auto:" : "sub:") + t.lang;
    o.textContent = t.label;
    ss.append(o);
  });
  // Lembra a última escolha (idioma do áudio e da legenda), se este vídeo a oferece.
  const { audioPref } = await chrome.storage.local.get("audioPref");
  if (audioPref) {
    if ([...sel.options].some((o) => o.value === audioPref.audio)) sel.value = audioPref.audio;
    if ([...ss.options].some((o) => o.value === audioPref.sub)) ss.value = audioPref.sub;
  }
  const n = r.tracks.length, ns = (r.subs || []).length;
  note.textContent = (n > 1 ? `${n} idiomas de áudio. O arquivo dublado leva o idioma no nome, ex.: [pt-BR].` : "Uma única faixa de áudio.") +
    ` ${ns ? ns + (ns === 1 ? " legenda disponível." : " legendas disponíveis.") : "Sem legendas."}`;
}

$("#audioScan").addEventListener("click", scanAudio);
const saveAudioPref = () => chrome.storage.local.set({ audioPref: { audio: $("#audioLang").value, sub: $("#subLang").value } });
$("#audioLang").addEventListener("change", saveAudioPref);
$("#subLang").addEventListener("change", saveAudioPref);

function selectedPageItems() {
  if (!pageInfo) return [];
  const s = new Set(pageInfo.checked || []);
  const seen = new Set(); // um endereço, um download, mesmo que apareça em dois itens
  return pageInfo.items.filter((i) => s.has(i.url) && !seen.has(i.url) && seen.add(i.url));
}
function refreshPageButton() {
  const n = selectedPageItems().length;
  const b = $("#pageDownload");
  b.disabled = !n;
  b.textContent = n ? `Baixar selecionados (${n})` : "Marque um ou mais vídeos";
}

$("#pageDownload").addEventListener("click", async () => {
  const sel = selectedPageItems();
  if (!sel.length) return;
  // Plano B: se a página inteira falhar, o helper tenta os melhores vídeos vistos na rede;
  // se um único vídeo da rede falhar (link vencido), tenta a página inteira.
  const media = pageInfo.items.filter((i) => !i.page && !i.drm && i.score >= 50 && !sel.includes(i)).map((i) => i.url);
  const items = sel.map((it, i) => ({
    url: it.url, course: "", module: "", moduleN: 0, plain: true,
    title: sel.length > 1 ? `${pageInfo.title} - ${i + 1}` : pageInfo.title, n: i + 1, subtitles: [],
    fallbacks: it.page ? media.slice(0, 2) : sel.length === 1 ? [pageInfo.dlUrl || pageInfo.url] : [],
  }));
  $("#pageDownload").disabled = true;
  const show = !$("#audioRow").hidden;
  const audioLang = show ? $("#audioLang").value : "";
  const sv = show ? $("#subLang").value : "";
  const subLang = sv.replace(/^(auto|sub):/, ""), subAuto = sv.startsWith("auto:");
  await send({ type: "batch", title: `${pageInfo.title} · ${plural(items.length, "vídeo", "vídeos")}`, items, referer: pageInfo.url, audioLang, subLang, subAuto });
  pageInfo.checked = [];
  pageInfo.touched = true;
  renderPageVideos();
});
$("#pageRefresh").addEventListener("click", () => {
  $("#pageMsg").textContent = "Procurando vídeos…";
  loadPageVideos();
});

// ---------------- configurações ----------------
async function renderSettings() {
  const s = await chrome.storage.local.get(["mode", "folder", "videoContainer", "videoQuality", "duplicates", "cookiesSource", "cookiesFile", "cookiesAlways"]);
  $("#duplicates").value = s.duplicates || "keep";
  const vc = s.videoContainer || "mp4", vq = s.videoQuality || "best";
  $("#videoContainer").value = vc;
  $("#videoQuality").value = vq;
  $("#videoNote").textContent = VIDEO_NOTES[vc] || "";
  $("#videoNote").classList.toggle("warn", vc === "avi");

  const mode = s.mode || "folder";
  document.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
  $("#folders").hidden = mode !== "folder";
  $("#askNote").hidden = mode !== "ask";
  const fp = $("#folderPath");
  fp.textContent = s.folder || "Não definida: será perguntada uma vez";
  fp.title = s.folder || "";
  fp.classList.toggle("dim", !s.folder);
  $("#pickFolder").textContent = s.folder ? "Alterar" : "Definir";

  const src = s.cookiesSource || "none";
  $("#cookieSource").value = src;
  $("#cookieFileRow").hidden = src !== "file";
  $("#cookieFilePath").textContent = s.cookiesFile || "Nenhum arquivo escolhido";
  $("#cookieFilePath").title = s.cookiesFile || "";
  $("#cookieFilePath").classList.toggle("dim", !s.cookiesFile);
  $("#cookieAlwaysRow").hidden = src === "none";
  $("#cookieAlways").checked = !!s.cookiesAlways;
  const chromiumWarn = ["chrome", "edge", "brave", "opera", "vivaldi", "chromium", "whale"].includes(src);
  $("#cookieNote").textContent =
    src === "none"
      ? "Para o YouTube pedir menos verificação anti-robô e para vídeos com restrição de idade, só para membros ou privados. Escolha o navegador em que você está logado no site (o Firefox é o que funciona melhor no Windows)."
      : chromiumWarn
      ? "Navegadores Chromium criptografam os cookies no Windows e o yt-dlp muitas vezes não consegue lê-los. Se falhar, feche totalmente esse navegador, ou use Firefox / um arquivo cookies.txt."
      : src === "file"
      ? "Exporte um cookies.txt do site (com uma extensão de cookies.txt) enquanto estiver logado."
      : "Usados só quando o vídeo pede login, a menos que 'todos os downloads' esteja marcado. Os cookies ficam no seu PC: o yt-dlp os lê na hora do download.";
  $("#cookieNote").classList.toggle("warn", chromiumWarn);
}

$("#cookieSource").addEventListener("change", async (e) => {
  const v = e.target.value;
  await chrome.storage.local.set({ cookiesSource: v });
  if (v === "file" && !(await chrome.storage.local.get("cookiesFile")).cookiesFile) pickCookieFile();
});
async function pickCookieFile() {
  const cur = (await chrome.storage.local.get("cookiesFile")).cookiesFile;
  send({ type: "pickCookieFile", initial: cur }); // o background grava o arquivo escolhido
}
$("#pickCookieFile").addEventListener("click", pickCookieFile);
$("#cookieAlways").addEventListener("change", (e) => chrome.storage.local.set({ cookiesAlways: e.target.checked }));

document.querySelectorAll(".seg button").forEach((b) =>
  b.addEventListener("click", () => chrome.storage.local.set({ mode: b.dataset.mode }))
);
$("#pickFolder").addEventListener("click", async () => {
  const cur = (await chrome.storage.local.get("folder")).folder;
  const res = await send({ type: "pickFolder", initial: cur, title: "Pasta para download" });
  if (res && res.folder) await chrome.storage.local.set({ folder: res.folder, mode: "folder" });
});
$("#folderPath").addEventListener("click", async () => {
  const v = (await chrome.storage.local.get("folder")).folder;
  if (v) send({ type: "reveal", folder: v });
});
$("#videoQuality").addEventListener("change", (e) => chrome.storage.local.set({ videoQuality: e.target.value }));
$("#videoContainer").addEventListener("change", (e) => chrome.storage.local.set({ videoContainer: e.target.value }));
$("#duplicates").addEventListener("change", (e) => chrome.storage.local.set({ duplicates: e.target.value }));

// ---------------- downloads ----------------
// Lote de "Vídeos nesta página" (itens "plain") fala em vídeos; lote de curso fala em aulas.
const isPageJob = (j) => (j.items || []).length > 0 && j.items.every((i) => i.plain);

function statusText(j) {
  const n = j.total || (j.items || []).length;
  const page = isPageJob(j);
  switch (j.status) {
    case "waiting":
      return "Aguardando você escolher a pasta…";
    case "downloading": {
      // Um vídeo só: sem "1 de 1" e sem repetir o título, que já está na linha de cima.
      const planB = /\(plano B\)$/.test(j.current || "") ? " · plano B" : "";
      if (j.stage === "retrying with login cookies") return "Precisa de login: tentando de novo com os cookies…";
      if (n <= 1) return (j.stage === "converting" ? "Convertendo…" : `Baixando · ${Math.round(j.percent || 0)}%`) + planB;
      const pos = `${page ? "Vídeo" : "Aula"} ${j.item || 1} de ${n}`;
      if (j.stage === "converting") return `${pos} · convertendo…`;
      return `${pos} · ${Math.round(j.percent || 0)}%` + (j.current ? ` · ${j.current}` : "");
    }
    case "done": {
      const parts = [page ? plural(j.count || 0, "baixado", "baixados") : plural(j.count || 0, "baixada", "baixadas")];
      if (j.existed) parts.push(`${j.existed} já existia${j.existed === 1 ? "" : "m"}`);
      if (j.failed) parts.push(`${j.failed} com erro`);
      return "Concluído · " + parts.join(" · ");
    }
    case "cancelled":
      return "Cancelado";
    case "error":
      return j.error || "Falhou";
  }
  return "";
}

async function renderJobs() {
  const { jobs = [] } = await chrome.storage.local.get("jobs");
  const ul = $("#jobs");
  ul.textContent = "";
  $("#empty").hidden = jobs.length > 0;
  for (const j of jobs) {
    const li = el("li", j.status);
    const t = el("div", "t");
    t.append(el("span", "tag", videoLabel(j.container, j.quality)), el("span", "name", j.title || "Curso"));
    t.lastChild.title = j.title || "";
    li.append(t, el("div", "sub" + (j.status === "error" ? " err" : ""), statusText(j)));
    if (j.status === "downloading") {
      const n = j.total || 1;
      const overall = (((j.item || 1) - 1) + (j.percent || 0) / 100) / n * 100;
      const bar = el("div", "bar");
      const fill = el("i");
      fill.style.width = Math.min(100, overall) + "%";
      bar.append(fill);
      li.append(bar);
    }
    if (j.status === "done" && j.failures && j.failures.length) {
      const d = el("details");
      d.append(el("summary", "", isPageJob(j) ? "Vídeos com erro" : "Aulas com erro"));
      const fl = el("ul", "fails");
      for (const f of j.failures) fl.append(el("li", "", `${f.title}: ${f.error}`));
      d.append(fl);
      li.append(d);
    }
    if (j.status === "error" && j.detail) {
      const d = el("details");
      d.append(el("summary", "", "Detalhes"), el("pre", "", j.detail));
      li.append(d);
    }
    const acts = el("div", "acts");
    if (j.status === "downloading" || j.status === "waiting") acts.append(btn("Cancelar", () => send({ type: "cancel", id: j.id })));
    if (j.status === "error" || j.status === "cancelled" || (j.status === "done" && j.failed))
      acts.append(btn(j.status === "done" ? "Tentar as que faltam" : "Tentar de novo", () => send({ type: "retry", id: j.id })));
    if (j.status === "done" && j.folder) acts.append(btn("Abrir a pasta", () => send({ type: "reveal", folder: j.folder })));
    if (acts.children.length) li.append(acts);
    ul.append(li);
  }
}

$("#clear").addEventListener("click", async () => {
  const { jobs = [] } = await chrome.storage.local.get("jobs");
  await chrome.storage.local.set({ jobs: jobs.filter((j) => j.status === "downloading" || j.status === "waiting") });
});

// ---------------- yt-dlp ----------------
function renderYtdlp(r) {
  const line = $("#ytdlpLine");
  line.textContent = "";
  if (!r || !r.current) {
    line.append(el("span", "", "yt-dlp: não foi possível verificar a versão"));
    return;
  }
  const state = r.updateAvailable ? "atualização disponível" : r.latest ? "atualizado" : "sem acesso ao GitHub";
  line.append(el("span", "", `yt-dlp ${r.current} (${r.channel}) · ${state}`));
  line.append(btn("Verificar", () => checkYtdlp(true), "link"));
  $("#updateBanner").hidden = !r.updateAvailable;
  $("#updateText").textContent = `Atualização do yt-dlp: ${r.current} → ${r.latest}`;
}
async function checkYtdlp(force) {
  if (force && $("#ytdlpLine").firstChild) $("#ytdlpLine").firstChild.textContent = "Verificando o yt-dlp…";
  renderYtdlp(await send({ type: "ytdlpStatus", force }));
}
$("#updateBtn").addEventListener("click", async () => {
  const b = $("#updateBtn");
  b.disabled = true;
  b.textContent = "Atualizando…";
  const r = await send({ type: "ytdlpUpdate" });
  b.disabled = false;
  b.textContent = "Atualizar";
  renderYtdlp(r);
  if (r && r.ok === false) $("#updateText").textContent = "A atualização falhou. Feche o Stacher se ele estiver baixando e tente de novo.";
});

// ---------------- início ----------------
chrome.storage.onChanged.addListener((changes) => {
  if (changes.jobs) renderJobs();
  if (changes.captures || changes.stashallAuto) renderCapture();
  if (Object.keys(changes).some((k) => !["jobs", "ytdlp", "captures", "stashallAuto"].includes(k))) renderSettings();
});
renderSettings();
renderJobs();
loadCourse();
loadPageVideos();
checkYtdlp(false);

send({ type: "ping" }).then((r) => {
  const ok = r && r.type === "pong" && r.ytdlp && r.ffmpeg;
  $("#health").className = "dot " + (ok ? "ok" : "bad");
  $("#health").title = ok
    ? "Helper conectado · " + ({ stacher: "usando o yt-dlp do Stacher", own: "usando a pasta tools do StashAll", path: "usando o yt-dlp do PATH" }[r.from] || "pronto")
    : r && r.type === "pong"
    ? "Helper conectado, mas o " + (!r.ytdlp ? "yt-dlp" : "ffmpeg") + " não foi encontrado. Rode o setup.bat de novo."
    : "Helper inacessível: " + ((r && r.error) || "rode o setup.bat");
});
