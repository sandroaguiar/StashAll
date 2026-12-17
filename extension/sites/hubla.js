// StashAll — leitor de cursos da área de membros Hubla (app.hub.la). Roda no contexto da extensão.
//
// A Hubla é uma página de uma só tela (SPA): a lista lateral é um acordeão de módulos, e tanto os
// módulos quanto as aulas de cada módulo só são desenhados quando estão perto da tela. Cada aula
// só revela o seu vídeo (HLS do Cloudflare Stream, com um endereço assinado que vale por algumas
// horas) quando é aberta e começa a carregar.
//
// Dois modos, pedidos pelo popup:
//  • módulo aberto (0.5.7): percorre as aulas do módulo que está expandido;
//  • curso inteiro (0.5.8): lê a lista de todos os módulos, abre um a um e percorre as aulas.
// Em ambos: clica em cada aula, espera o player pedir o manifesto (.../manifest/video.m3u8), guarda
// a captura na lista da extensão e, no fim, a extensão baixa tudo.
//
// O que o script lê: o texto e a miniatura da lista lateral, e a lista de pedidos que o navegador
// já fez (performance.getEntriesByType). Não faz pedidos próprios e não lê credenciais.
(() => {
  if (window.__stashallHubla) return;
  window.__stashallHubla = true;

  const SITE = "Hubla";
  const AUTO_KEY = "stashallAuto";
  const TOTALS_KEY = "hublaTotals"; // área -> total de conteúdos do curso (visto na última leitura completa)
  const RECENT_MS = 2 * 3600 * 1000; // capturas mais novas que isso são reaproveitadas
  const WAIT_MS = 25000; // quanto esperar o vídeo de cada aula
  // Manifesto mestre do Cloudflare Stream: https://<host>/<token JWT>/manifest/video.m3u8
  const MANIFEST_RE = /^https:\/\/[^/]+\/(eyJ[\w-]+\.[\w-]+\.[\w-]+)\/manifest\/video\.m3u8/i;
  const THUMB_RE = /stream-thumbnail\.hub\.la\/([0-9a-f]{32})/i;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const diag = []; // notas curtas da última captura (aparecem no aviso quando algo falha)
  const usedSubs = new Set(); // vídeos já atribuídos a uma aula nesta captura
  const areaId = () => (location.pathname.match(/^\/m\/([^/]+)/) || [])[1] || "";
  const onCoursePage = () => /^\/m\/[^/]+\/(p|s)\//.test(location.pathname);
  const rowId = (row) => row.uid || "i" + (row.mn || 0) + "." + row.i;
  // Documento ("Páginas"): arquivo guardado no Google Cloud Storage com endereço assinado (não precisa de login).
  const DOC_RE = /^https:\/\/storage\.googleapis\.com\/[^/]+\/assets\/[^?#]+\?[^#]*Signature=/i;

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
    // O vídeo que já está aberto traz o mesmo endereço no <source> (a lista de pedidos do navegador é
    // curta e pode já ter perdido esse pedido, por exemplo depois de recarregar a página).
    document.querySelectorAll("video source[src]").forEach((s) => {
      const m = s.src.match(MANIFEST_RE);
      if (m && !out.some((x) => x.url === s.src)) out.push({ url: s.src, sub: jwtSub(m[1]), t: -1, dom: true });
    });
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

  function scrollerOf(el) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight + 4) return p;
    }
    return document.scrollingElement || document.documentElement;
  }

  const headers = () => [...document.querySelectorAll("h3 > button")];

  function sidebarScroller() {
    const b = headers()[0];
    return b ? scrollerOf(b) : null;
  }

  // Número, título e total de conteúdos de um módulo, lidos do cabeçalho dele.
  function headerInfo(btn) {
    const n = parseInt(((btn.querySelector(".font-semibold > span") || {}).textContent || "").trim(), 10) || 0;
    const title = ((btn.querySelector("h4") || {}).textContent || "").trim() || "Módulo " + n;
    // O total vem do próprio "N conteúdo(s)": ler o texto do botão inteiro cola o número no fim do título ("MED 2.0" + "4").
    const cnt = [...btn.querySelectorAll("span")].find((s) => /conte[úu]do/i.test(s.textContent || ""));
    const total = parseInt((((cnt && cnt.textContent) || "").match(/(\d+)/) || [])[1] || "0", 10);
    return { n, title, total };
  }

  // O módulo expandido na lista lateral.
  function openModule() {
    const btn = document.querySelector('h3 > button[aria-expanded="true"]');
    return btn ? headerInfo(btn) : null;
  }

  // Todos os módulos do curso: a lista lateral só desenha os que estão perto da tela, então rola até o fim.
  async function listModules() {
    const mods = new Map();
    const sc = sidebarScroller();
    if (!sc) return [];
    const start = sc.scrollTop;
    const read = () =>
      headers().forEach((b) => {
        const m = headerInfo(b);
        if (m.n && !mods.has(m.n)) mods.set(m.n, m);
      });
    sc.scrollTop = 0;
    await sleep(400);
    for (let pass = 0; pass < 100; pass++) {
      read();
      const before = sc.scrollTop;
      sc.scrollBy(0, Math.max(200, Math.floor(sc.clientHeight * 0.6)));
      await sleep(350);
      if (Math.abs(sc.scrollTop - before) < 2) {
        read();
        break;
      }
    }
    sc.scrollTop = start;
    return [...mods.values()].sort((a, b) => a.n - b.n);
  }

  // A Hubla redesenha a lista lateral a cada troca de aula: elementos guardados antes deixam de estar
  // na página. Por isso o módulo é reencontrado (por número e título) a cada uso, rolando a lista se preciso.
  const headerNow = (mod) => headers().find((b) => {
    const i = headerInfo(b);
    return i.n === mod.n && i.title === mod.title;
  });

  async function findHeader(mod) {
    let b = headerNow(mod);
    if (b) return b;
    const sc = sidebarScroller();
    if (!sc) return null;
    sc.scrollTop = 0;
    await sleep(300);
    for (let pass = 0; pass < 100; pass++) {
      b = headerNow(mod);
      if (b) return b;
      const before = sc.scrollTop;
      sc.scrollBy(0, Math.max(200, Math.floor(sc.clientHeight * 0.6)));
      await sleep(300);
      if (Math.abs(sc.scrollTop - before) < 2) return headerNow(mod) || null;
    }
    return null;
  }

  const regionOf = (b) => b.closest("h3").parentElement.querySelector('[role="region"]');

  // A região de aulas do módulo (abre o módulo se estiver fechado).
  async function liveRegion(mod) {
    for (let k = 0; k < 4; k++) {
      let b = await findHeader(mod);
      if (b) {
        if (b.getAttribute("aria-expanded") !== "true") {
          b.click();
          await sleep(700);
          b = headerNow(mod) || b;
        }
        for (let w = 0; w < 12; w++) {
          const bb = headerNow(mod);
          const r = bb && bb.getAttribute("aria-expanded") === "true" ? regionOf(bb) : null;
          if (r && r.querySelector("[data-index]")) return r;
          await sleep(300);
        }
      }
      await sleep(400);
    }
    return null;
  }

  // As linhas de aula que estão desenhadas agora (a lista só desenha as que cabem na tela).
  function readRows(region) {
    const out = [];
    region.querySelectorAll("[data-index]").forEach((d) => {
      const i = parseInt(d.getAttribute("data-index"), 10);
      if (isNaN(i)) return;
      const img = d.querySelector("img");
      const uid = ((img && img.src) || "").match(THUMB_RE);
      // O mesmo elemento mostra "21 min" nos vídeos e o tipo ("Publicação", "Páginas"…) nos outros conteúdos.
      const dur = ((d.querySelector('[data-testid="video-duration"]') || {}).textContent || "").trim();
      out.push({
        i,
        title: ((d.querySelector("h5") || {}).textContent || "").trim() || "Aula " + (i + 1),
        uid: uid ? uid[1].toLowerCase() : "",
        isVideo: !!uid || /\d+\s*(min|h|s|seg)\b|\d+:\d{2}/i.test(dur),
        isDoc: !uid && /^p[aá]ginas$/i.test(dur),
      });
    });
    return out;
  }

  // Lê todas as linhas do módulo, rolando a lista se ela for maior que a tela.
  async function gatherRows(mod) {
    const region = await liveRegion(mod);
    if (!region) return [];
    const rows = new Map();
    const sc = scrollerOf(region);
    const start = sc.scrollTop;
    const read = () =>
      readRows(region).forEach((r) => {
        const old = rows.get(r.i);
        if (!old || (!old.uid && r.uid)) rows.set(r.i, r);
      });
    region.scrollIntoView({ block: "start" });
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

  // Devolve o elemento da linha i do módulo, rolando a lista até ele se preciso.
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

  // Clica na aula. Devolve também o código da miniatura lido agora: as miniaturas chegam um instante
  // depois das linhas, então na leitura inicial algumas ainda podem estar sem código.
  async function clickRow(mod, i) {
    const d = await ensureRow(mod, i);
    if (!d) return { ok: false };
    const m = ((d.querySelector("img") || {}).src || "").match(THUMB_RE);
    (d.querySelector(".cursor-pointer") || d).click();
    return { ok: true, uid: m ? m[1].toLowerCase() : "" };
  }

  // ---------------- estado da captura (compartilhado com o popup) ----------------
  const getAuto = async () => (await chrome.storage.local.get(AUTO_KEY))[AUTO_KEY] || null;
  const setAuto = (st) => (st ? chrome.storage.local.set({ [AUTO_KEY]: st }) : chrome.storage.local.remove(AUTO_KEY));

  // Espera o manifesto da aula. Devolve {hit}, {stopped} (o usuário clicou em Parar) ou {} (tempo esgotado).
  async function waitManifest(uid, since) {
    const t0 = Date.now();
    while (Date.now() - t0 < WAIT_MS) {
      if (!(await getAuto())) return { stopped: true };
      const all = manifests();
      // Com o código do vídeo conhecido, qualquer manifesto dele serve (inclusive o do <source> da aula aberta).
      let hit = uid ? all.find((x) => x.sub === uid && (x.t >= since || x.dom)) : all.filter((x) => x.t >= since).pop();
      // Sem o código da miniatura e sem pedido novo: a aula clicada já era a aberta, e o vídeo é o que está
      // na página (desde que não tenha sido dado a outra aula nesta captura).
      if (!hit && !uid && Date.now() - t0 > 5000) hit = all.find((x) => x.dom && !usedSubs.has(x.sub));
      if (hit) return { hit };
      await sleep(400);
    }
    return {};
  }

  async function finish(st) {
    await setAuto(null);
    chrome.runtime.sendMessage({
      type: "autoCaptureDone", host: st.host, courseId: st.courseId, moduleN: st.moduleN || 0, title: st.title, since: st.started, att: st.att, diag: diag.slice(0, 6).join(" | "),
      label: st.moduleN ? "" : "curso inteiro", referer: st.referer, captured: st.done.length + st.skipped, failed: st.failed,
    });
  }

  const lessonLabel = (mod, row) => `${String(mod.n).padStart(2, "0")}.${String(row.i + 1).padStart(2, "0")} · ${row.title}`;

  // Legenda (transcrição .vtt) da aula aberta. O endereço assinado já está na página, no <track> do
  // vídeo (vale 24 h); o código do vídeo no caminho tem que bater com o da aula capturada.
  async function readSubtitles(sub) {
    if (!sub) return [];
    for (let k = 0; k < 8; k++) {
      const out = [];
      for (const t of document.querySelectorAll("video track")) {
        const src = t.src || "";
        if (!src.includes(sub) || !/\.vtt(\?|$)/i.test(src.split("?")[0])) continue;
        out.push({ lang: t.srclang || "pt", label: t.label || "", src });
      }
      if (out.length) return out;
      await sleep(400);
    }
    return [];
  }

  function sendCapture(st, mod, row, url, subtitles, extra) {
    return chrome.runtime.sendMessage({
      type: "capture",
      capture: {
        key: location.hostname + ":" + st.courseId + ":" + rowId(row),
        site: SITE,
        host: location.hostname,
        courseId: st.courseId,
        course: st.course,
        module: mod.title,
        moduleN: mod.n,
        loId: rowId(row),
        n: row.i + 1,
        title: row.title,
        url,
        subtitles: subtitles || [],
        referer: st.referer,
        ts: Date.now(),
        ...(extra || {}),
      },
    });
  }

  // ---------------- anexos da aula (botão "Baixar") ----------------
  // O observador sites/hubla-capture.js (no contexto da página) engole o salvamento do navegador e
  // devolve os bytes do arquivo que a página já recebeu; aqui eles seguem, em pedaços, para o helper.
  function waitFile(ms) {
    return new Promise((resolve) => {
      const done = (v) => {
        clearTimeout(timer);
        window.removeEventListener("message", on);
        resolve(v);
      };
      const on = (e) => {
        if (e.source !== window || !e.data || e.data.stashall !== "hubla-file") return;
        done(e.data.error ? null : e.data);
      };
      const timer = setTimeout(() => done(null), ms);
      window.addEventListener("message", on);
    });
  }

  function toB64(u8) {
    let s = "";
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }

  async function sendFile(st, mod, f) {
    const bytes = new Uint8Array(f.buffer);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const CH = 384 * 1024;
    for (let off = 0, seq = 0; off === 0 || off < bytes.length; off += CH, seq++) {
      const r = await chrome.runtime.sendMessage({
        type: "saveAttachment", id, seq, last: off + CH >= bytes.length, name: f.name || "anexo",
        course: st.course, module: mod.title, moduleN: mod.n, data: toB64(bytes.subarray(off, off + CH)),
      });
      if (!r || r.type === "error" || r.error) throw new Error((r && r.error) || "sem resposta do helper");
      if (r.skip) return { existed: true };
    }
    return { existed: false };
  }

  // Botões "Baixar" de anexos na aula aberta: o texto ao redor mostra o tamanho do arquivo (529 KB…).
  function attachmentButtons() {
    const hasSize = (b) => {
      let p = b;
      for (let k = 0; k < 4 && p; k++, p = p.parentElement) if (/\d\s?(KB|MB|GB)\b/i.test(p.innerText || "")) return true;
      return false;
    };
    // O botão tem um ícone dentro, então vale o texto do próprio elemento (não só "sem filhos").
    const own = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    return [...document.querySelectorAll("*")].filter((e) => own(e) === "Baixar" && hasSize(e));
  }

  async function grabAttachments(st, mod) {
    const out = { saved: 0, existed: 0, failed: 0 };
    const btns = attachmentButtons();
    if (!btns.length) return out;
    window.postMessage({ stashall: "hubla-arm", on: true }, location.origin);
    await sleep(100);
    try {
      for (const b of btns) {
        const waiting = waitFile(30000);
        b.click();
        const f = await waiting;
        if (!f) {
          out.failed++;
          continue;
        }
        try {
          const r = await sendFile(st, mod, f);
          if (r.existed) out.existed++;
          else out.saved++;
        } catch (_) {
          out.failed++;
        }
      }
    } finally {
      window.postMessage({ stashall: "hubla-arm", on: false }, location.origin);
    }
    return out;
  }

  // ---------------- captura ----------------
  // Documento ("Páginas"): ao abrir o conteúdo, a página pede o arquivo (PDF…) num endereço assinado.
  function docRequests(since) {
    return performance.getEntriesByType("resource").filter((r) => r.startTime >= since && DOC_RE.test(r.name));
  }

  function docExt(url) {
    const base = url.split("?")[0];
    for (const im of document.querySelectorAll("img[alt]")) {
      if ((im.src || "").split("?")[0] !== base) continue;
      const m = (im.alt || "").match(/(\.[A-Za-z0-9]{2,5})$/);
      if (m) return m[1].toLowerCase();
    }
    return ".pdf";
  }

  // O quadrinho da linha do documento já traz o endereço assinado do próprio arquivo (e o nome dele no alt).
  async function docFromRow(mod, row) {
    for (let k = 0; k < 10; k++) {
      const d = await ensureRow(mod, row.i);
      const im = d && d.querySelector("img");
      if (im && DOC_RE.test(im.src || "")) {
        const m = (im.alt || "").match(/(\.[A-Za-z0-9]{2,5})$/);
        return { url: im.src, ext: m ? m[1].toLowerCase() : ".pdf" };
      }
      await sleep(400);
    }
    return null;
  }

  async function captureDoc(mod, row, others) {
    const direct = await docFromRow(mod, row);
    if (direct) return { doc: direct };
    // Plano B: abre o conteúdo e vê qual arquivo a página pede.
    for (let attempt = 0; attempt < 2; attempt++) {
      performance.clearResourceTimings();
      const since = performance.now();
      const c = await clickRow(mod, row.i);
      if (!c.ok) return {};
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        if (!(await getAuto())) return { stopped: true };
        const hits = docRequests(since);
        if (hits.length) {
          const url = hits[hits.length - 1].name;
          return { doc: { url, ext: docExt(url) } };
        }
        await sleep(400);
      }
      const other = others.find((o) => o.i !== row.i);
      if (other) {
        await clickRow(mod, other.i);
        await sleep(1500);
      }
    }
    return {};
  }

  async function captureRow(mod, row, others) {
    if (row.isDoc) return captureDoc(mod, row, others);
    // A aula que já está tocando não pede o vídeo de novo: procura entre os pedidos já feitos.
    if (row.uid) {
      const pre = manifests().filter((x) => x.sub === row.uid);
      if (pre.length) return { hit: pre[pre.length - 1] };
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      performance.clearResourceTimings();
      const since = performance.now();
      const c = await clickRow(mod, row.i);
      if (!c.ok) return {};
      if (!row.uid && c.uid) row.uid = c.uid; // passa a valer também para a chave da captura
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

  async function startAuto(scope) {
    if (!onCoursePage()) return { error: "Abra uma aula do curso na Hubla para capturar os vídeos." };
    if (await getAuto()) return { error: "Já existe uma captura em andamento. Clique em Parar para recomeçar." };
    const all = scope === "all";
    const mod = all ? null : openModule();
    if (!all && !mod)
      return { error: /\/s\//.test(location.pathname)
        ? "Abra uma aula do módulo (clique nela) para a lista de módulos aparecer à direita, e tente de novo."
        : "Expanda um módulo na lista de aulas (à direita) e tente de novo." };

    const course = courseTitle();
    const st = {
      host: location.hostname, courseId: areaId(), course, moduleN: all ? 0 : mod.n,
      title: all ? course : `${course} · ${mod.title}`, referer: location.origin + "/",
      phase: "lendo", queue: [], index: 0, total: 0, skipped: 0, done: [], failed: [], started: Date.now(),
      att: { saved: 0, existed: 0, failed: 0 },
      attOk: (await chrome.storage.local.get(["mode", "folder"]).then((s) => s.mode === "folder" && !!s.folder).catch(() => false)),
    };
    await setAuto(st);
    run(st, all, mod).catch(() => {}); // segue em segundo plano; o popup acompanha pelo estado guardado
    return { ok: true };
  }

  async function run(st, all, onlyMod) {
    try {
      // 1) Lê as aulas dos módulos (só o aberto, ou todos).
      const mods = all ? await listModules() : [onlyMod];
      if (!mods.length) throw new Error("não achei a lista de módulos");
      if (all) {
        const { [TOTALS_KEY]: t = {} } = await chrome.storage.local.get(TOTALS_KEY);
        t[st.courseId] = mods.reduce((a, m) => a + m.total, 0);
        await chrome.storage.local.set({ [TOTALS_KEY]: t });
      }
      const { captures = [] } = await chrome.storage.local.get("captures");
      const fresh = new Set(
        captures.filter((x) => x.host === st.host && x.courseId === st.courseId && Date.now() - x.ts < RECENT_MS).map((x) => x.loId)
      );
      const jobs = [];
      const rowsByMod = new Map();
      let skipped = 0, missing = 0;
      for (const mod of mods) {
        if (!mod.total) continue;
        if (!(await getAuto())) return;
        const rows = await gatherRows(mod);
        rows.forEach((r) => (r.mn = mod.n));
        rowsByMod.set(mod.n, rows);
        missing += Math.max(0, mod.total - rows.length); // linhas que a lista não chegou a desenhar
        for (const row of rows.filter((r) => r.isVideo || r.isDoc)) {
          if (fresh.has(rowId(row))) skipped++;
          else jobs.push({ mod, row });
        }
      }
      diag.length = 0;
      usedSubs.clear();
      diag.push(`módulos ${mods.length}, linhas ${[...rowsByMod.values()].reduce((a, r) => a + r.length, 0)}, a capturar ${jobs.length}, já capturadas ${skipped}`);
      let cur = await getAuto();
      if (!cur) return;
      Object.assign(cur, {
        phase: "capturando", queue: jobs.map((j) => j.mod.n + ":" + rowId(j.row)), total: jobs.length + skipped, skipped,
        failed: Array.from({ length: missing }, (_, k) => "?" + k),
      });
      await setAuto(cur);
      st = cur;
      if (!jobs.length) return finish(st);

      // 2) Abre as aulas uma a uma e guarda o vídeo de cada uma.
      for (let k = 0; k < jobs.length; k++) {
        if (!(await getAuto())) return; // o usuário clicou em Parar
        const { mod, row } = jobs[k];
        const r = await captureRow(mod, row, rowsByMod.get(mod.n) || []);
        if (r.stopped) return;
        const now = await getAuto();
        if (!now) return;
        if (r.hit) {
          if (r.hit.sub) usedSubs.add(r.hit.sub);
          if (!row.uid && r.hit.sub) row.uid = r.hit.sub; // a captura passa a ter o mesmo id de uma feita com a miniatura
          await sendCapture(st, mod, row, r.hit.url, await readSubtitles(r.hit.sub));
          now.done.push(mod.n + ":" + rowId(row));
          if (now.attOk) {
            const a = await grabAttachments(now, mod);
            if (a.saved || a.existed || a.failed) diag.push(`anexos de ${lessonLabel(mod, row)}: salvos ${a.saved}, já existiam ${a.existed}, falhas ${a.failed}`);
            now.att = { saved: (now.att.saved || 0) + a.saved, existed: (now.att.existed || 0) + a.existed, failed: (now.att.failed || 0) + a.failed };
          }
        } else if (r.doc) {
          await sendCapture(st, mod, row, r.doc.url, [], { kind: "file", ext: r.doc.ext });
          now.done.push(mod.n + ":" + rowId(row));
        } else {
          now.failed.push(lessonLabel(mod, row));
          diag.push(`falhou ${lessonLabel(mod, row)}: código ${row.uid ? "ok" : "sem"}, manifestos ${manifests().length}, <source> ${document.querySelectorAll("video source[src]").length}`);
        }
        pauseVideos();
        now.index = k + 1;
        await setAuto(now);
        st = now;
        await sleep(500);
      }
      await finish(st);
    } catch (e) {
      await setAuto(null);
      chrome.runtime.sendMessage({
        type: "autoCaptureDone", host: st.host, courseId: st.courseId, moduleN: st.moduleN || 0, title: st.title, since: st.started, diag: diag.slice(0, 6).join(" | "),
        label: st.moduleN ? "" : "curso inteiro", referer: st.referer, captured: 0, failed: ["erro: " + e.message],
      });
    }
  }

  // ---------------- popup ----------------
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg) return;
    if (msg.type === "stashallAutoStart") {
      startAuto(msg.scope).then(reply).catch((e) => reply({ error: "Erro ao capturar: " + e.message }));
      return true;
    }
    if (msg.type !== "stashallGetCourse") return;
    if (!onCoursePage()) {
      reply({ error: "Abra uma aula do curso na Hubla (e expanda o módulo) para capturar os vídeos." });
      return;
    }
    const mod = openModule();
    const course = courseTitle();
    chrome.storage.local.get(TOTALS_KEY).then((o) => {
      const total = ((o[TOTALS_KEY] || {})[areaId()]) || 0;
      reply({
        mode: "capture",
        site: SITE,
        host: location.hostname,
        course: { id: areaId(), title: course },
        total, // só se conhece depois da primeira captura do curso inteiro
        known: true,
        noHint: true,
        autoLabel: mod
          ? `Capturar e baixar o módulo ${mod.n} (${mod.total} ${mod.total === 1 ? "conteúdo" : "conteúdos"})`
          : /\/s\//.test(location.pathname) ? "Abra uma aula do módulo para capturar só ele" : "Expanda um módulo para capturar só ele",
        autoDisabled: !mod,
        autoAllLabel: "Capturar e baixar o curso inteiro",
        referer: location.origin + "/",
      });
    });
    return true;
  });
})();
