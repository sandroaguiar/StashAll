// StashAll — fundo da extensão: guarda as configurações, fala com o helper (com.stashall.host)
// e acompanha os downloads em lote mostrados no popup.
const HOST = "com.stashall.host";
const API = typeof browser !== "undefined" ? browser : chrome;

function videoLabel(container, quality) {
  return (container || "mp4").toUpperCase() + (quality && quality !== "best" ? " " + quality + "p" : "");
}

async function getSettings() {
  const s = await chrome.storage.local.get(["mode", "folder", "lastFolder", "videoContainer", "videoQuality", "duplicates", "cookiesSource", "cookiesFile", "cookiesAlways"]);
  return {
    mode: s.mode || "folder",
    folder: s.folder || "",
    lastFolder: s.lastFolder || "",
    videoContainer: s.videoContainer || "mp4",
    videoQuality: s.videoQuality || "best",
    duplicates: s.duplicates || "keep",
    // "Cookies de login": o yt-dlp lê os cookies do navegador escolhido (ou de um cookies.txt)
    // só quando o vídeo pede login, a menos que "Usar em todos os downloads" esteja marcado.
    cookies: { source: s.cookiesSource || "none", file: s.cookiesFile || "", always: !!s.cookiesAlways },
  };
}

// ---------- mensagens do popup ----------
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  switch (msg.type) {
    case "batch":
      startBatch({ title: msg.title, items: msg.items, referer: msg.referer, audioLang: msg.audioLang || "", subLang: msg.subLang || "", subAuto: !!msg.subAuto }).then(() => reply({ ok: true }));
      return true;
    case "audioTracks":
      audioTracks(msg.url).then(reply);
      return true;
    case "capture":
      saveCapture(msg.capture).then(() => reply({ ok: true }));
      return true;
    case "autoCaptureDone":
      autoCaptureDone(msg).then(() => reply({ ok: true }));
      return true;
    case "pageMedia":
      mediaQueue.then(() => mediaStore.get("media:" + msg.tabId)).then((o) => reply(o["media:" + msg.tabId] || []));
      return true;
    case "siteCheck":
      siteCheck(msg.url).then(reply);
      return true;
    case "clearCaptures":
      clearCaptures(msg.host, msg.courseId).then(() => reply({ ok: true }));
      return true;
    case "cancel":
      cancelJob(msg.id);
      reply({ ok: true });
      return;
    case "retry":
      retryJob(msg.id).then(() => reply({ ok: true }));
      return true;
    case "pickFolder":
      pickFolder(msg.initial, msg.title).then(reply);
      return true;
    case "pickCookieFile":
      pickCookieFile(msg.initial).then(reply);
      return true;
    case "saveAttachment":
      saveAttachment(msg).then(reply);
      return true;
    case "reveal":
      oneShot({ action: "reveal", path: msg.path, folder: msg.folder }).then(reply);
      return true;
    case "open":
      oneShot({ action: "open", path: msg.path }).then(reply);
      return true;
    case "ping":
      oneShot({ action: "ping" }).then(reply);
      return true;
    case "ytdlpStatus":
      ytdlpStatus(msg.force).then(reply);
      return true;
    case "ytdlpUpdate":
      oneShot({ action: "ytdlpUpdate" }).then(async (r) => {
        if (r && r.current) await chrome.storage.local.set({ ytdlp: { ...r, ts: Date.now() } });
        reply(r);
      });
      return true;
  }
});

// ---------- aulas capturadas (plataformas como a Docebo, que só revelam o vídeo ao abrir a aula) ----------
// Guardadas por aula (host:id). Os links de vídeo expiram em algumas horas: a captura mais
// recente substitui a anterior, e capturas com mais de 2 dias são descartadas.
let captureQueue = Promise.resolve();
function saveCapture(c) {
  captureQueue = captureQueue.then(async () => {
    if (!c || !c.key || !c.url) return;
    const { captures = [] } = await chrome.storage.local.get("captures");
    const fresh = captures.filter((x) => x.key !== c.key && Date.now() - (x.ts || 0) < 2 * 86400 * 1000);
    fresh.push(c);
    await chrome.storage.local.set({ captures: fresh.slice(-500) });
  }).catch(() => {});
  return captureQueue;
}
function clearCaptures(host, courseId) {
  captureQueue = captureQueue.then(async () => {
    const { captures = [] } = await chrome.storage.local.get("captures");
    await chrome.storage.local.set({ captures: captures.filter((x) => !(x.host === host && String(x.courseId) === String(courseId))) });
  }).catch(() => {});
  return captureQueue;
}

// The content script finished opening every lesson of a course: download what was captured.
async function autoCaptureDone(m) {
  await captureQueue;
  if (m.diag) await chrome.storage.local.set({ hublaDiag: { text: String(m.diag), ts: Date.now() } });
  const { captures = [] } = await chrome.storage.local.get("captures");
  const list = captures
    // Com "since": só o que foi capturado nesta rodada ou reaproveitado (até 2 h antes); sobras velhas, de links já vencidos, ficam de fora.
    .filter((c) => c.host === m.host && String(c.courseId) === String(m.courseId) && (!m.moduleN || c.moduleN === m.moduleN) && (!m.since || c.ts >= m.since - 2 * 3600 * 1000))
    .sort((a, b) => (a.moduleN || 0) - (b.moduleN || 0) || (a.n || 999) - (b.n || 999) || a.ts - b.ts);
  if (!list.length)
    return notify("Nada capturado", `${m.title}: nenhum vídeo nem documento foi capturado.` + (m.diag ? ` [${String(m.diag).slice(0, 300)}]` : ""));
  const items = list.map((c, i) => ({
    url: c.url, course: c.course, module: c.module || "", moduleN: c.moduleN || 0, title: c.title, n: c.n || i + 1, subtitles: c.subtitles || [],
    kind: c.kind || "", ext: c.ext || "",
  }));
  if (m.failed && m.failed.length)
  {
    const nomes = m.failed.filter((x) => / · /.test(String(x))).slice(0, 3);
    notify(
      "Algumas aulas não foram capturadas",
      `${m.failed.length} aula(s) não revelaram o vídeo` + (nomes.length ? ": " + nomes.join("; ") + (m.failed.length > nomes.length ? "…" : "") : "") + '. Abra-as à mão e use "Baixar capturadas".'
    );
  }
  if (m.att && (m.att.saved || m.att.existed || m.att.failed)) {
    const p = [];
    if (m.att.saved) p.push(`${m.att.saved} anexo(s) salvo(s) em "Anexos"`);
    if (m.att.existed) p.push(`${m.att.existed} já existia(m)`);
    if (m.att.failed) p.push(`${m.att.failed} não pôde(ram) ser salvo(s)`);
    notify("Anexos das aulas", `${m.title}: ${p.join(" · ")}.`);
  }
  await startBatch({ title: `${m.title}${m.label === "" ? "" : " · " + (m.label || "curso inteiro")}`, items, referer: m.referer });
}

// ---------- vídeos vistos na rede de cada aba ("Vídeos nesta página") ----------
// O navegador avisa a extensão de cada resposta que uma aba recebe; guardamos as que são vídeo
// (listas .m3u8/.mpd e arquivos .mp4/.webm…), sem os pedaços pequenos dos streams.
// Ficam em storage.session: o fundo da extensão pode dormir e acordar sem perder a lista.
const MEDIA_EXT = /\.(m3u8|mpd|mp4|m4v|webm|mov|mkv|flv)(\?|#|$)/i;
const SEGMENT = /\.(ts|m4s|aac|m4a|vtt|webvtt|key)(\?|#|$)|[/_-](seg|segment|chunk|frag|fragment)[-_]?\d+|\/range\/|[?&](range|bytestart|byteend)=|googlevideo\.com|doubleclick|googlesyndication/i;

function classify(url, type, length) {
  if (!/^https?:/i.test(url) || SEGMENT.test(url)) return null;
  const t = (type || "").toLowerCase();
  const ext = (url.match(MEDIA_EXT) || [])[1];
  if (/mpegurl/.test(t) || (ext && ext.toLowerCase() === "m3u8")) return "HLS";
  if (/dash\+xml/.test(t) || (ext && ext.toLowerCase() === "mpd")) return "DASH";
  if (/^video\//.test(t) || ext) {
    if (length && length < 300 * 1024) return null; // um pedaço ou um vídeo curtinho de anúncio
    return (ext || t.split("/")[1] || "vídeo").toUpperCase();
  }
  return null;
}

let mediaQueue = Promise.resolve();
const mediaStore = chrome.storage.session || chrome.storage.local;
function rememberMedia(tabId, item) {
  mediaQueue = mediaQueue.then(async () => {
    const key = "media:" + tabId;
    const list = (await mediaStore.get(key))[key] || [];
    const path = item.url.split("?")[0];
    const prev = list.find((x) => x.url.split("?")[0] === path);
    if (prev) {
      if (item.size > (prev.size || 0)) { prev.size = item.size; await mediaStore.set({ [key]: list }); }
      return;
    }
    list.push(item);
    await mediaStore.set({ [key]: list.slice(-40) });
  }).catch(() => {});
}

chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0) return;
    const h = (name) => ((d.responseHeaders || []).find((x) => x.name.toLowerCase() === name) || {}).value || "";
    // Tamanho real do arquivo: num pedido parcial ("Range"), o total vem depois da barra em content-range.
    const total = parseInt((h("content-range").match(/\/(\d+)\s*$/) || [])[1] || "0", 10);
    const size = total || parseInt(h("content-length") || "0", 10) || 0;
    const kind = classify(d.url, h("content-type"), size);
    if (kind) rememberMedia(d.tabId, { url: d.url, kind, size, ts: Date.now() });
  },
  { urls: ["<all_urls>"], types: ["xmlhttprequest", "media", "other"] },
  ["responseHeaders"]
);

// Nova página na aba (não só troca de endereço dentro dela): a lista recomeça.
chrome.webNavigation?.onCommitted?.addListener?.((d) => {
  if (d.frameId === 0) mediaStore.remove("media:" + d.tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => mediaStore.remove("media:" + tabId));

// O yt-dlp conhece este site? A resposta (nome do extrator) fica guardada por endereço nesta sessão.
async function siteCheck(url) {
  const key = "site:" + url;
  const cached = (await mediaStore.get(key))[key];
  if (cached && Date.now() - cached.ts < 6 * 3600 * 1000) return cached;
  const r = await oneShot({ action: "siteCheck", url });
  if (!r || r.type !== "site") return { extractor: "", error: (r && r.error) || "sem resposta" };
  const val = { extractor: r.extractor || "", error: r.error || "", ts: Date.now() };
  if (!r.error) await mediaStore.set({ [key]: val }); // um tempo esgotado pode ser só a rede: tenta de novo depois

  return val;
}

// Janela "escolher pasta". No Firefox o popup fecha assim que a janela abre, e o código do popup morre
// junto: por isso a pasta escolhida é gravada aqui, no fundo da extensão. Usa uma porta (e não um pedido
// único) para o navegador manter o fundo ativo até o usuário escolher.
// Escolha do cookies.txt: como a da pasta, quem grava a resposta é o background (no Firefox o
// popup fecha quando a janela de escolha abre).
function pickCookieFile(initial) {
  return new Promise((resolve) => {
    let port;
    try {
      port = chrome.runtime.connectNative(HOST);
    } catch (e) {
      return resolve({ type: "error", error: String(e) });
    }
    let done = false;
    const end = (r) => {
      if (done) return;
      done = true;
      try { port.disconnect(); } catch (_) {}
      resolve(r);
    };
    port.onMessage.addListener(async (m) => {
      if (m.type === "alive") return;
      if (m.type === "file" && m.file) await chrome.storage.local.set({ cookiesFile: m.file, cookiesSource: "file" });
      end(m);
    });
    port.onDisconnect.addListener((p) => {
      const err = (p && p.error && p.error.message) || (chrome.runtime.lastError && chrome.runtime.lastError.message);
      end({ type: "error", error: err || "O helper fechou inesperadamente." });
    });
    port.postMessage({ action: "pickFile", initial });
  });
}

function pickFolder(initial, title) {
  return new Promise((resolve) => {
    let port;
    try {
      port = chrome.runtime.connectNative(HOST);
    } catch (e) {
      return resolve({ type: "error", error: String(e) });
    }
    let done = false;
    const end = (r) => {
      if (done) return;
      done = true;
      try { port.disconnect(); } catch (_) {}
      resolve(r);
    };
    port.onMessage.addListener(async (m) => {
      if (m.type === "alive") return;
      if (m.type === "folder" && m.folder) await chrome.storage.local.set({ folder: m.folder, mode: "folder" });
      end(m);
    });
    port.onDisconnect.addListener((p) => {
      const err = (p && p.error && p.error.message) || (chrome.runtime.lastError && chrome.runtime.lastError.message);
      end({ type: "error", error: err || "O helper fechou inesperadamente." });
    });
    port.postMessage({ action: "pickFolder", initial, title });
  });
}

// Anexo de aula (Hubla): os bytes chegam em pedaços do content script; cada anexo usa uma conexão
// própria com o helper, que grava em  <pasta fixa>\Curso\NN - Módulo\Anexos\nome.
const attachments = new Map();
async function saveAttachment(m) {
  const s = await chrome.storage.local.get(["mode", "folder", "duplicates"]);
  if (s.mode !== "folder" || !s.folder) return { type: "error", error: "Defina uma Pasta fixa para salvar anexos." };
  return new Promise((resolve) => {
    let a = attachments.get(m.id);
    const finish = (r) => {
      attachments.delete(m.id);
      try { a.port.disconnect(); } catch (_) {}
      resolve(r);
    };
    if (!a) {
      let port;
      try {
        port = chrome.runtime.connectNative(HOST);
      } catch (e) {
        return resolve({ type: "error", error: String(e) });
      }
      a = { port, waiter: null };
      attachments.set(m.id, a);
      port.onMessage.addListener((r) => {
        if (r.type === "alive") return;
        const w = a.waiter;
        a.waiter = null;
        if (w) w(r);
      });
      port.onDisconnect.addListener(() => {
        const w = a.waiter;
        a.waiter = null;
        attachments.delete(m.id);
        if (w) w({ type: "error", error: "O helper fechou inesperadamente." });
      });
    }
    a.waiter = (r) => (r.type === "error" || r.skip || m.last ? finish(r) : resolve(r));
    a.port.postMessage({
      action: "saveChunk", id: m.id, seq: m.seq, last: m.last, folder: s.folder, duplicates: s.duplicates || "keep",
      course: m.course, module: m.module, moduleN: m.moduleN, name: m.name, data: m.data,
    });
  });
}

function oneShot(payload) {
  return new Promise((resolve) => {
    chrome.runtime.sendNativeMessage(HOST, payload, (res) => {
      if (chrome.runtime.lastError) resolve({ type: "error", error: chrome.runtime.lastError.message });
      else resolve(res);
    });
  });
}

async function ytdlpStatus(force) {
  const { ytdlp } = await chrome.storage.local.get("ytdlp");
  if (!force && ytdlp && Date.now() - ytdlp.ts < 12 * 3600 * 1000) return ytdlp;
  const r = await oneShot({ action: "ytdlpStatus" });
  if (r && r.current) {
    const val = { ...r, ts: Date.now() };
    await chrome.storage.local.set({ ytdlp: val });
    return val;
  }
  return r;
}

// ---------- downloads em lote ----------
const ports = new Map(); // id do job -> porta do helper

// The helper sends messages in quick bursts ("started", then "lesson 1 of 9"…). Each update reads
// and rewrites the job list, so they run one at a time, in order: otherwise a later update made
// from a stale copy erases an earlier one (the job stayed "waiting for a folder" while downloading).
let jobQueue = Promise.resolve();
function updateJob(id, patch) {
  jobQueue = jobQueue.then(() => writeJob(id, patch)).catch(() => {});
  return jobQueue;
}

async function writeJob(id, patch) {
  const { jobs = [] } = await chrome.storage.local.get("jobs");
  const i = jobs.findIndex((j) => j.id === id);
  if (i >= 0) Object.assign(jobs[i], patch);
  else jobs.unshift({ id, ...patch });
  await chrome.storage.local.set({ jobs: jobs.slice(0, 25) });
  updateBadge(jobs);
}

async function getJob(id) {
  const { jobs = [] } = await chrome.storage.local.get("jobs");
  return jobs.find((j) => j.id === id);
}

function updateBadge(jobs) {
  const active = jobs.filter((j) => j.status === "downloading" || j.status === "waiting").length;
  chrome.action.setBadgeBackgroundColor({ color: "#1565c0" });
  chrome.action.setBadgeText({ text: active ? String(active) : "" });
}

// Faixas de áudio de um vídeo (idiomas / dublagens). Guarda a última resposta por 30 min: a consulta leva alguns segundos.
const audioCache = new Map();
async function audioTracks(url) {
  const c = audioCache.get(url);
  if (c && Date.now() - c.ts < 30 * 60 * 1000) return c.res;
  const res = await oneShot({ action: "audioTracks", url, cookies: (await getSettings()).cookies });
  if (res && res.type === "audioTracks" && !res.error) audioCache.set(url, { ts: Date.now(), res });
  return res;
}

async function startBatch(job, existingId) {
  const s = await getSettings();
  const folder = s.mode === "folder" ? s.folder || null : null;
  const id = existingId || Date.now() + "-" + Math.random().toString(36).slice(2, 6);
  await updateJob(id, {
    title: job.title, items: job.items, referer: job.referer, audioLang: job.audioLang || "", subLang: job.subLang || "", subAuto: !!job.subAuto,
    container: s.videoContainer, quality: s.videoQuality,
    status: folder ? "downloading" : "waiting", percent: 0, item: 0, total: job.items.length, current: "",
    error: "", detail: "", count: 0, existed: 0, failed: 0, failures: [], folder: "", file: "", ts: Date.now(),
  });

  let port;
  try {
    port = chrome.runtime.connectNative(HOST);
  } catch (e) {
    return fail(id, String(e));
  }
  ports.set(id, port);
  let finished = false;
  const finish = () => {
    finished = true;
    ports.delete(id);
    try { port.disconnect(); } catch (_) {}
  };
  port.onMessage.addListener((m) => {
    if (m.type === "alive") return; // sinal do helper durante etapas longas
    if (m.type === "started") {
      updateJob(id, { status: "downloading", folder: m.folder });
      chrome.storage.local.set({ lastFolder: m.folder });
      // "Pasta fixa" sem pasta ainda: a primeira escolhida passa a ser a pasta fixa.
      if (s.mode === "folder" && !s.folder) chrome.storage.local.set({ folder: m.folder });
    } else if (m.type === "progress") {
      const patch = { percent: m.percent || 0, item: m.item || 0, total: m.total || 0, stage: m.stage || "" };
      if (m.current) patch.current = m.current;
      updateJob(id, patch);
    } else if (m.type === "done") {
      finish();
      updateJob(id, {
        status: "done", percent: 100, stage: "", folder: m.folder, file: m.file || "",
        count: m.count || 0, existed: m.existed || 0, failed: m.failed || 0, failures: m.failures || [],
      });
      const parts = [`${m.count || 0} baixada${m.count === 1 ? "" : "s"}`];
      if (m.existed) parts.push(`${m.existed} já existia${m.existed === 1 ? "" : "m"}`);
      if (m.failed) parts.push(`${m.failed} com erro`);
      notify(`Concluído: ${job.title}`, parts.join(" · "));
    } else if (m.type === "cancelled") {
      finish();
      updateJob(id, { status: "cancelled", stage: "" });
    } else if (m.type === "error") {
      finish();
      fail(id, m.error, m.detail);
    }
  });
  port.onDisconnect.addListener((p) => {
    ports.delete(id);
    if (finished) return;
    const err = (p && p.error && p.error.message) || (chrome.runtime.lastError && chrome.runtime.lastError.message);
    fail(id, err || "O helper fechou inesperadamente.");
  });
  port.postMessage({
    action: "batch",
    items: job.items,
    referer: job.referer,
    audioLang: job.audioLang || "",
    subLang: job.subLang || "",
    subAuto: !!job.subAuto,
    format: "video",
    container: s.videoContainer,
    quality: s.videoQuality,
    duplicates: s.duplicates,
    cookies: s.cookies,
    folder,
    lastFolder: s.lastFolder || s.folder,
  });
}

function cancelJob(id) {
  const port = ports.get(id);
  if (port) port.postMessage({ action: "cancel" });
  else updateJob(id, { status: "cancelled" });
}

async function retryJob(id) {
  const j = await getJob(id);
  if (!j || !j.items) return;
  let items = j.items;
  // Lote concluído com erros: tenta só as aulas que falharam.
  if (j.status === "done" && j.failures && j.failures.length) {
    const bad = new Set(j.failures.map((f) => f.title));
    items = j.items.filter((it) => bad.has(it.title));
  }
  if (!items.length) return;
  await startBatch({ title: j.title, items, referer: j.referer, audioLang: j.audioLang || "", subLang: j.subLang || "", subAuto: !!j.subAuto }, id);
}

async function fail(id, error, detail) {
  await updateJob(id, { status: "error", error: error || "O download falhou.", detail: detail || "", stage: "" });
  notify("Falha no download", (error || "").slice(0, 200));
}

function notify(title, message) {
  chrome.notifications.create({ type: "basic", iconUrl: chrome.runtime.getURL("icons/128.png"), title, message: message || "" });
}

chrome.runtime.onStartup.addListener(() => ytdlpStatus(false));

// When the extension (re)loads, no helper is connected yet: a job still marked as running was
// stopped by the reload or by closing the browser. Show it as interrupted, so it can be retried.
jobQueue = jobQueue.then(async () => {
  const { jobs = [] } = await chrome.storage.local.get("jobs");
  let changed = false;
  for (const j of jobs) {
    if ((j.status === "downloading" || j.status === "waiting") && !ports.has(j.id)) {
      Object.assign(j, { status: "error", error: "Interrompido (a extensão ou o navegador foi fechado). Clique em Tentar de novo.", detail: "", stage: "" });
      changed = true;
    }
  }
  if (changed) await chrome.storage.local.set({ jobs });
  updateBadge(jobs);
});
