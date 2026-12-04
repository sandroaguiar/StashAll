// StashAll — observador para plataformas Docebo (ex.: Bentley Learn). Roda NO CONTEXTO DA PÁGINA.
//
// A Docebo não põe os vídeos na página: cada aula só revela o seu vídeo quando é aberta, numa
// resposta da própria API (/learn/v1/lo/<id>/play). Este script apenas OLHA as respostas que a
// página já recebeu — a do curso (nome e ordem das aulas) e a de cada aula aberta (vídeo e
// legendas) — e as repassa para a extensão. Não faz pedidos próprios e não lê credenciais.
(() => {
  if (window.__stashallDoceboCapture) return;
  window.__stashallDoceboCapture = true;

  const COURSE_RE = /\/learn\/v1\/courses\/(\d+)(?:\?|$)/;
  const PLAY_RE = /\/learn\/v1\/lo\/(\d+)\/play(?:\?|$)/;
  const abs = (u) => (u && u.startsWith("//") ? "https:" + u : u || "");

  function post(kind, data) {
    window.postMessage({ __stashall: true, kind, data }, location.origin);
  }

  function handle(url, json) {
    if (!json || !json.data) return;
    let m = url.match(PLAY_RE);
    if (m) {
      const p = json.data.launch_params || {};
      if (!p.mp4_url && !p.hls_url) return; // não é vídeo (PDF, quiz…)
      post("play", {
        loId: m[1],
        mp4: abs(p.mp4_url),
        hls: p.disable_hls ? "" : abs(p.hls_url),
        subtitles: (p.subtitles || []).map((s) => ({ lang: s.srclang || "", label: s.label || "", src: abs(s.src) })),
      });
      return;
    }
    m = url.match(COURSE_RE);
    if (m && json.data.name && Array.isArray(json.data.tree)) {
      const titles = {}, slugs = {}, types = {};
      const walk = (nodes) =>
        (nodes || []).forEach((n) => {
          if (!n.is_folder) {
            titles[String(n.id)] = n.name;
            slugs[String(n.id)] = n.slug_name || "";
            types[String(n.id)] = n.type || "";
          }
          if (n.children) walk(n.children);
        });
      walk(json.data.tree);
      const order = (json.data.chapter_sequence || Object.keys(titles)).map(String);
      post("course", { id: String(json.data.id || m[1]), name: json.data.name, slug: json.data.slug_name || "", order, titles, slugs, types });
    }
  }

  // fetch()
  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    const res = await origFetch.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (COURSE_RE.test(url) || PLAY_RE.test(url)) res.clone().json().then((j) => handle(url, j)).catch(() => {});
    } catch (_) {}
    return res;
  };

  // XMLHttpRequest (a interface da Docebo usa principalmente este)
  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__stashallUrl = String(url || "");
    return origOpen.apply(this, arguments);
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    const url = this.__stashallUrl || "";
    if (COURSE_RE.test(url) || PLAY_RE.test(url)) {
      this.addEventListener("load", () => {
        try {
          const j = this.responseType === "json" ? this.response : JSON.parse(this.responseText);
          handle(url, j);
        } catch (_) {}
      });
    }
    return origSend.apply(this, arguments);
  };
})();
