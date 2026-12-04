// StashAll — ponte para plataformas Docebo (ex.: Bentley Learn). Roda no contexto da extensão.
//
// 1. Captura: recebe do observador (docebo-capture.js) o curso e cada aula aberta e guarda a aula
//    na lista de capturas da extensão.
// 2. Curso inteiro: quando o popup pede, abre as aulas uma a uma nesta aba, clica em
//    "Start/Resume training" (é esse clique que faz a página pedir o vídeo), espera a captura
//    e segue para a próxima. No fim, a extensão baixa tudo. O estado fica guardado na extensão,
//    porque cada aula é uma página nova.
(() => {
  if (window.__stashallDocebo) return;
  window.__stashallDocebo = true;

  const SITE = /bentley\.com$/.test(location.hostname) ? "Bentley Learn" : "Docebo";
  const AUTO_KEY = "stashallAuto";
  const RECENT_MS = 2 * 3600 * 1000; // capturas mais novas que isso são reaproveitadas
  const START_RE = /^\s*(start|resume|continue|restart)\s+(training|learning|lesson|course)\b|^\s*(iniciar|retomar|continuar|come[cç]ar)\b/i;

  const courses = {}; // id do curso -> { id, name, slug, order, titles, slugs, types }
  const capturedHere = new Set(); // aulas capturadas nesta página
  const courseIdInUrl = () => (location.pathname.match(/\/learn\/courses\/(\d+)/) || [])[1];
  const courseSlugInUrl = () => (location.pathname.match(/\/learn\/courses\/\d+\/([^/]+)/) || [])[1] || "";
  const lessonIdInUrl = () => (location.pathname.match(/\/lessons\/(\d+)/) || [])[1];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---------------- captura ----------------
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || !e.data.__stashall) return;
    const { kind, data } = e.data;
    if (kind === "course") {
      courses[data.id] = data;
    } else if (kind === "play") {
      const cid = courseIdInUrl();
      const c = (cid && courses[cid]) || null;
      const n = c ? c.order.indexOf(String(data.loId)) + 1 : 0;
      const title = (c && c.titles[String(data.loId)]) || document.title.split(" - ")[0] || "Aula " + data.loId;
      capturedHere.add(String(data.loId));
      chrome.runtime.sendMessage({
        type: "capture",
        capture: {
          key: location.hostname + ":" + data.loId,
          site: SITE,
          host: location.hostname,
          courseId: cid || (c && c.id) || "",
          course: (c && c.name) || "Curso " + (cid || ""),
          loId: String(data.loId),
          n: n > 0 ? n : 0,
          title,
          url: data.hls || data.mp4,
          mp4: data.mp4,
          subtitles: data.subtitles,
          referer: location.origin + "/",
          ts: Date.now(),
        },
      });
    }
  });

  // ---------------- curso inteiro ----------------
  const getAuto = async () => (await chrome.storage.local.get(AUTO_KEY))[AUTO_KEY] || null;
  const setAuto = (st) => (st ? chrome.storage.local.set({ [AUTO_KEY]: st }) : chrome.storage.local.remove(AUTO_KEY));

  function lessonUrl(st, id) {
    const slug = st.slugs[id];
    return `${location.origin}/learn/courses/${st.courseId}/${st.courseSlug}/lessons/${id}` + (slug ? "/" + slug : "");
  }

  async function startAuto() {
    const cid = courseIdInUrl();
    const c = cid && courses[cid];
    if (!c) return { error: "Recarregue a página do curso (F5) e tente de novo: o StashAll ainda não conhece a lista de aulas." };
    const { captures = [] } = await chrome.storage.local.get("captures");
    const fresh = new Set(
      captures.filter((x) => x.host === location.hostname && String(x.courseId) === cid && Date.now() - x.ts < RECENT_MS).map((x) => x.loId)
    );
    const videos = c.order.filter((id) => !c.types[id] || c.types[id] === "video");
    const queue = videos.filter((id) => !fresh.has(id));
    const st = {
      host: location.hostname, courseId: cid, courseSlug: courseSlugInUrl() || c.slug, slugs: c.slugs,
      title: c.name, referer: location.origin + "/", queue, index: 0, total: videos.length,
      skipped: videos.length - queue.length, done: [], failed: [], started: Date.now(),
    };
    if (!queue.length) {
      await finish(st);
      return { ok: true, nothingToDo: true };
    }
    await setAuto(st);
    location.assign(lessonUrl(st, queue[0]));
    return { ok: true };
  }

  async function finish(st) {
    await setAuto(null);
    chrome.runtime.sendMessage({
      type: "autoCaptureDone", host: st.host, courseId: st.courseId, title: st.title, referer: st.referer,
      captured: st.done.length + st.skipped, failed: st.failed,
    });
  }

  function findStartButton() {
    const els = document.querySelectorAll("button, a, [role=button], span, div");
    for (const el of els) {
      if (el.children.length > 2) continue;
      const t = (el.textContent || "").trim();
      if (t.length < 40 && START_RE.test(t)) return el.closest("button, a, [role=button]") || el;
    }
    return null;
  }

  // Se uma captura automática está em andamento neste curso, cuida da aula desta página.
  async function runAuto() {
    let st = await getAuto();
    if (!st || st.host !== location.hostname || courseIdInUrl() !== st.courseId) return;
    const id = st.queue[st.index];
    if (!id) return finish(st);
    if (lessonIdInUrl() !== id) {
      location.assign(lessonUrl(st, id));
      return;
    }
    // Espera o botão do player e clica nele (é o clique que faz a página pedir o vídeo).
    const t0 = Date.now();
    let clicked = false;
    while (Date.now() - t0 < 30000) {
      if (capturedHere.has(id)) break;
      if (!(await getAuto())) return; // o usuário clicou em Parar
      if (!clicked) {
        const b = findStartButton();
        if (b) {
          b.click();
          clicked = true;
        }
      }
      await sleep(500);
    }
    st = await getAuto();
    if (!st) return;
    if (capturedHere.has(id)) st.done.push(id);
    else st.failed.push(id);
    st.index++;
    if (st.index >= st.queue.length) return finish(st);
    await setAuto(st);
    await sleep(800);
    location.assign(lessonUrl(st, st.queue[st.index]));
  }

  // ---------------- popup ----------------
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg) return;
    if (msg.type === "stashallAutoStart") {
      startAuto().then(reply);
      return true;
    }
    if (msg.type !== "stashallGetCourse") return;
    const cid = courseIdInUrl();
    if (!cid) {
      reply({ error: "Abra um curso da " + SITE + " (a página de uma aula) para capturar os vídeos." });
      return;
    }
    const c = courses[cid];
    reply({
      mode: "capture",
      site: SITE,
      host: location.hostname,
      course: { id: cid, title: (c && c.name) || "Curso " + cid },
      total: c ? c.order.filter((id) => !c.types || !c.types[id] || c.types[id] === "video").length : 0,
      known: !!c,
      referer: location.origin + "/",
    });
  });

  // Dá tempo para a página carregar antes de procurar o botão do player.
  if (document.readyState === "complete") setTimeout(runAuto, 1500);
  else window.addEventListener("load", () => setTimeout(runAuto, 1500));
})();
