// StashAll — leitor de cursos da área de membros Hubla (app.hub.la). Roda no contexto da extensão.
//
// A Hubla é uma página de uma só tela (SPA): a lista lateral mostra os módulos, e as aulas de um
// módulo só aparecem quando ele é aberto. Cada aula só revela o seu vídeo (HLS do Cloudflare
// Stream, com um endereço assinado que vale por algumas horas) quando é aberta e começa a carregar.
//
// Versão 0.5.7 — MÓDULO ABERTO: o popup pede, e este script percorre as aulas do módulo que está
// expandido: clica em cada uma, espera o player pedir o manifesto (.../manifest/video.m3u8) e o
// guarda na lista de capturas da extensão. No fim, a extensão baixa tudo.
//
// O que o script lê: o texto e a miniatura das linhas da lista lateral, e a lista de pedidos que o
// navegador já fez (performance.getEntriesByType). Não faz pedidos próprios e não lê credenciais.
(() => {
  if (window.__stashallHubla) return;
  window.__stashallHubla = true;

  const SITE = "Hubla";
  const AUTO_KEY = "stashallAuto";
  const RECENT_MS = 2 * 3600 * 1000; // capturas mais novas que isso são reaproveitadas
  const WAIT_MS = 25000; // quanto esperar o vídeo de cada aula
  // Manifesto mestre do Cloudflare Stream: https://<host>/<token JWT>/manifest/video.m3u8
  const MANIFEST_RE = /^https:\/\/[^/]+\/(eyJ[\w-]+\.[\w-]+\.[\w-]+)\/manifest\/video\.m3u8/i;
  const THUMB_RE = /stream-thumbnail\.hub\.la\/([0-9a-f]{32})/i;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const areaId = () => (location.pathname.match(/^\/m\/([^/]+)/) || [])[1] || "";
  const onCoursePage = () => /^\/m\/[^/]+\/(p|s)\//.test(location.pathname);

  try {
    performance.setResourceTimingBufferSize(3000); // os pedaços do vídeo enchem o padrão (250) rápido
  } catch (_) {}

  // ---------------- manifestos vistos pelo navegador ----------------
  // O "sub" do token é o código do vídeo: o mesmo que aparece na miniatura da aula.
  function jwtSub(tok) {
    try {
      const b = tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const p = JSON.parse(atob(b + "=".repeat((4 - (b.length % 4)) % 4)));
      return String(p.sub || p.uid || "");
    } catch (_) {
      return "";
    }
  }

  function manifests() {
    const out = [];
    for (const r of performance.getEntriesByType("resource")) {
      const m = r.name.match(MANIFEST_RE);
      if (m) out.push({ url: r.name, sub: jwtSub(m[1]), t: r.startTime });
    }
    return out;
  }

  const pauseVideos = () =>
    document.querySelectorAll("video").forEach((v) => {
      try {
        v.pause();
      } catch (_) {}
    });

  // ---------------- leitura da página ----------------
  function courseTitle() {
    const aid = areaId();
    // Há mais de um link para o curso (o menu "Início" e o nome do curso): vale o texto mais longo.
    let best = "";
    for (const a of document.querySelectorAll(`a[href="/m/${aid}"]`)) {
      const t = (a.textContent || "").trim();
      if (t.length > best.length) best = t;
    }
    return best || (document.title || "Curso").trim() || "Curso";
  }

  // O módulo expandido na lista lateral.
  function openModule() {
    const btn = document.querySelector('h3 > button[aria-expanded="true"]');
    if (!btn) return null;
    const item = btn.closest("h3").parentElement;
    const region = item.querySelector('[role="region"]');
    if (!region) return null;
    const n = parseInt(((btn.querySelector(".font-semibold > span") || {}).textContent || "").trim(), 10) || 0;
    const title = ((btn.querySelector("h4") || {}).textContent || "").trim() || "Módulo " + n;
    const total = parseInt(((btn.textContent || "").match(/(\d+)\s*conte[úu]do/i) || [])[1] || "0", 10);
    return { btn, region, n, title, total };
  }

  // As linhas de aula que estão desenhadas agora (a lista só desenha as que cabem na tela).
  function readRows(region) {
    const out = [];
    region.querySelectorAll("[data-index]").forEach((d) => {
      const i = parseInt(d.getAttribute("data-index"), 10);
      if (isNaN(i)) return;
      const img = d.querySelector("img");
      const uid = ((img && img.src) || "").match(THUMB_RE);
      out.push({
        i,
        title: ((d.querySelector("h5") || {}).textContent || "").trim() || "Aula " + (i + 1),
        uid: uid ? uid[1].toLowerCase() : "",
        isVideo: !!d.querySelector('[data-testid="video-duration"]') || !!uid,
      });
    });
    return out;
  }

  function scrollerOf(el) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 4) return p;
    }
    return document.scrollingElement || document.documentElement;
  }

  // Lê todas as linhas do módulo, rolando a lista se ela for maior que a tela.
  async function gatherRows(mod) {
    const rows = new Map();
    const sc = scrollerOf(mod.region);
    const start = sc.scrollTop;
    const read = () =>
      readRows(mod.region).forEach((r) => {
        const old = rows.get(r.i);
        if (!old || (!old.uid && r.uid)) rows.set(r.i, r);
      });
    mod.region.scrollIntoView({ block: "start" });
    await sleep(300);
    for (let pass = 0; pass < 80; pass++) {
      read();
      if (mod.total && rows.size >= mod.total) break;
      const before = sc.scrollTop;
      sc.scrollBy(0, Math.max(200, Math.floor(sc.clientHeight * 0.7)));
      await sleep(350);
      if (Math.abs(sc.scrollTop - before) < 2) {
        read();
        break;
      }
    }
    sc.scrollTop = start;
    return [...rows.values()].sort((a, b) => a.i - b.i);
  }

  // A Hubla redesenha a lista lateral a cada troca de aula: o elemento guardado antes deixa de
  // estar na página. Por isso o módulo é reencontrado (pelo título) a cada clique.
  async function liveRegion(mod) {
    for (let k = 0; k < 20; k++) {
      const b = [...document.querySelectorAll("h3 > button")].find(
        (x) => ((x.querySelector("h4") || {}).textContent || "").trim() === mod.title
      );
      if (b) {
        if (b.getAttribute("aria-expanded") !== "true") {
          b.click();
          await sleep(500);
        }
        const r = b.closest("h3").parentElement.querySelector('[role="region"]');
        if (r) return r;
      }
      await sleep(300);
    }
    return null;
  }

  // Devolve o elemento da linha i, rolando a lista até ele se preciso.
  async function ensureRow(mod, i) {
    const region = await liveRegion(mod);
    if (!region) return null;
    const find = () => region.querySelector(`[data-index="${i}"]`);
    let d = find();
    if (d) return d;
    const sc = scrollerOf(region);
    const rowH = mod.total ? region.clientHeight / mod.total : 90;
    const top = region.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    sc.scrollTop = Math.max(0, top + i * rowH - sc.clientHeight / 2);
    for (let k = 0; k < 6 && !d; k++) {
      await sleep(250);
      d = find();
    }
    return d;
  }

  async function clickRow(mod, i) {
    const d = await ensureRow(mod, i);
    if (!d) return false;
    (d.querySelector(".cursor-pointer") || d).click();
    return true;
  }

  // ---------------- estado da captura (compartilhado com o popup) ----------------
  const getAuto = async () => (await chrome.storage.local.get(AUTO_KEY))[AUTO_KEY] || null;
  const setAuto = (st) => (st ? chrome.storage.local.set({ [AUTO_KEY]: st }) : chrome.storage.local.remove(AUTO_KEY));

  // Espera o manifesto da aula. Devolve {hit}, {stopped} (o usuário clicou em Parar) ou {} (tempo esgotado).
  async function waitManifest(uid, since) {
    const t0 = Date.now();
    while (Date.now() - t0 < WAIT_MS) {
      if (!(await getAuto())) return { stopped: true };
      const list = manifests().filter((x) => x.t >= since);
      const hit = uid ? list.find((x) => x.sub === uid) : list[list.length - 1];
      if (hit) return { hit };
      await sleep(400);
    }
    return {};
  }

  async function finish(st, label) {
    await setAuto(null);
    chrome.runtime.sendMessage({
      type: "autoCaptureDone", host: st.host, courseId: st.courseId, title: st.title, label, referer: st.referer,
      captured: st.done.length + st.skipped, failed: st.failed,
    });
  }

  function sendCapture(st, mod, row, url) {
    return chrome.runtime.sendMessage({
      type: "capture",
      capture: {
        key: location.hostname + ":" + (row.uid || st.courseId + ":" + row.i),
        site: SITE,
        host: location.hostname,
        courseId: st.courseId,
        course: st.course,
        module: mod.title,
        moduleN: mod.n,
        loId: row.uid || String(row.i),
        n: row.i + 1,
        title: row.title,
        url,
        subtitles: [],
        referer: st.referer,
        ts: Date.now(),
      },
    });
  }

  // ---------------- módulo aberto ----------------
  async function startAuto() {
    if (!onCoursePage()) return { error: "Abra uma aula do curso na Hubla para capturar os vídeos." };
    const mod = openModule();
    if (!mod) return { error: "Expanda um módulo na lista de aulas (à direita) e tente de novo." };
    if (await getAuto()) return { error: "Já existe uma captura em andamento. Clique em Parar para recomeçar." };

    const course = courseTitle();
    const courseId = areaId() + ":m" + mod.n;
    const rows = await gatherRows(mod);
    const videos = rows.filter((r) => r.isVideo);
    if (!videos.length) return { error: "Não encontrei aulas em vídeo neste módulo." };

    // Aulas capturadas há pouco (e ainda válidas) não são abertas de novo.
    const { captures = [] } = await chrome.storage.local.get("captures");
    const fresh = new Set(
      captures.filter((x) => x.host === location.hostname && x.courseId === courseId && Date.now() - x.ts < RECENT_MS).map((x) => x.loId)
    );
    const queue = videos.filter((r) => !fresh.has(r.uid || String(r.i)));
    const missing = mod.total ? Math.max(0, mod.total - rows.length) : 0; // linhas que a lista não chegou a desenhar
    const st = {
      host: location.hostname, courseId, course, title: `${course} · ${mod.title}`, referer: location.origin + "/",
      queue: queue.map((r) => r.uid || String(r.i)), index: 0, total: videos.length, skipped: videos.length - queue.length,
      done: [], failed: Array.from({ length: missing }, (_, k) => "?" + k), started: Date.now(),
    };
    if (!queue.length) {
      await finish(st, "");
      return { ok: true, nothingToDo: true };
    }
    await setAuto(st);
    runAuto(st, mod, queue); // segue em segundo plano; o popup acompanha pelo estado guardado
    return { ok: true };
  }

  async function captureRow(mod, row, others) {
    // A aula que já está tocando não pede o vídeo de novo: procura entre os pedidos já feitos.
    if (row.uid) {
      const pre = manifests().filter((x) => x.sub === row.uid);
      if (pre.length) return { hit: pre[pre.length - 1] };
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      performance.clearResourceTimings();
      const since = performance.now();
      if (!(await clickRow(mod, row.i))) return {};
      const r = await waitManifest(row.uid, since);
      if (r.hit || r.stopped) return r;
      // Segunda tentativa: abre outra aula e volta a esta (cobre o caso de a aula já estar aberta).
      const other = others.find((o) => o.i !== row.i);
      if (other) {
        await clickRow(mod, other.i);
        await sleep(1500);
      }
    }
    return {};
  }

  async function runAuto(st, mod, queue) {
    try {
      for (let k = 0; k < queue.length; k++) {
        const row = queue[k];
        const cur = await getAuto();
        if (!cur) return; // o usuário clicou em Parar
        const r = await captureRow(mod, row, queue);
        if (r.stopped) return;
        const now = (await getAuto()) || null;
        if (!now) return;
        if (r.hit) {
          await sendCapture(st, mod, row, r.hit.url);
          now.done.push(row.uid || String(row.i));
        } else {
          now.failed.push(row.uid || String(row.i));
        }
        pauseVideos();
        now.index = k + 1;
        await setAuto(now);
        st = now;
        await sleep(500);
      }
      await finish(st, "");
    } catch (e) {
      await setAuto(null);
      chrome.runtime.sendMessage({ type: "autoCaptureDone", host: st.host, courseId: st.courseId, title: st.title, label: "", referer: st.referer, captured: 0, failed: ["erro: " + e.message] });
    }
  }

  // ---------------- popup ----------------
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg) return;
    if (msg.type === "stashallAutoStart") {
      startAuto().then(reply).catch((e) => reply({ error: "Erro ao capturar o módulo: " + e.message }));
      return true;
    }
    if (msg.type !== "stashallGetCourse") return;
    if (!onCoursePage()) {
      reply({ error: "Abra uma aula do curso na Hubla (e expanda o módulo) para capturar os vídeos." });
      return;
    }
    const mod = openModule();
    const course = courseTitle();
    reply({
      mode: "capture",
      site: SITE,
      host: location.hostname,
      course: { id: areaId() + ":m" + (mod ? mod.n : 0), title: mod ? `${course} · ${mod.title}` : course },
      total: mod ? mod.total : 0,
      known: !!mod,
      autoLabel: mod ? `Capturar e baixar o módulo ${mod.n} (${mod.total} ${mod.total === 1 ? "conteúdo" : "conteúdos"})` : "Expanda um módulo para capturar",
      referer: location.origin + "/",
    });
  });
})();
