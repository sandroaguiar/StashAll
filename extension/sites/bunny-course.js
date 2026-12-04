// StashAll — leitor de cursos em Next.js com vídeos no Bunny Stream (o curso inteiro vem num bloco "courseData" da página).
//
// A página de qualquer aula traz o curso inteiro num bloco de dados do Next.js
// ("courseData": módulos → aulas → video_url do player Bunny). Este script lê esse bloco
// e responde ao popup com a lista pronta para baixar.
(() => {
  if (window.__stashallBunnyCourse) return;
  window.__stashallBunnyCourse = true;

  // Junta o texto dos blocos self.__next_f.push([1,"..."]) de um HTML ou da página atual.
  function rscFromScripts(texts) {
    let all = "";
    const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
    for (const t of texts) {
      for (const m of t.matchAll(re)) {
        try {
          all += JSON.parse(m[1]);
        } catch (_) {}
      }
    }
    return all;
  }

  // O objeto JSON que vem logo depois de "key": no texto (contando chaves, respeitando strings).
  function extractObject(text, key) {
    const i = text.indexOf('"' + key + '":');
    if (i < 0) return null;
    const j = text.indexOf("{", i);
    let depth = 0, inStr = false, esc = false;
    for (let k = j; k < text.length; k++) {
      const c = text[k];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try {
          return JSON.parse(text.slice(j, k + 1));
        } catch (_) {
          return null;
        }
      }
    }
    return null;
  }

  const courseIdInUrl = () => (location.pathname.match(/\/curso\/(\d+)/) || [])[1];

  function toResult(cd) {
    const modules = (cd.modules || [])
      .map((m, mi) => ({
        n: mi + 1,
        id: m.id,
        title: String(m.title || "Módulo " + (mi + 1)).trim(),
        lessons: (m.lessons || [])
          .map((l, li) => ({ n: li + 1, id: l.id, title: String(l.title || "Aula " + (li + 1)).trim(), url: l.video_url }))
          .filter((l) => /^https?:\/\//.test(l.url || "")),
      }))
      .filter((m) => m.lessons.length);
    return {
      site: "Jornadahub",
      course: { id: cd.id, title: String(cd.title || "Curso " + cd.id).trim() },
      referer: location.origin + "/",
      modules,
    };
  }

  async function readCourse() {
    // 1) Os dados que vieram com a página.
    let cd = extractObject(rscFromScripts([...document.scripts].map((s) => s.textContent || "")), "courseData");
    // 2) Navegou para outro curso sem recarregar? Lê a página atual de novo (com o login do site).
    if (!cd || (courseIdInUrl() && String(cd.id) !== courseIdInUrl())) {
      const f = typeof content !== "undefined" && content.fetch ? content.fetch : fetch; // Firefox: fetch como a página
      const html = await (await f(location.pathname, { credentials: "include" })).text();
      cd = extractObject(rscFromScripts([html]), "courseData");
    }
    if (!cd) return { error: "Não encontrei os dados do curso nesta página. Abra uma aula do curso." };
    return toResult(cd);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg && msg.type === "stashallGetCourse") {
      readCourse()
        .then(reply)
        .catch((e) => reply({ error: "Erro ao ler o curso: " + e.message }));
      return true;
    }
  });
})();
