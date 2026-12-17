// StashAll — observador dos anexos da Hubla. Roda NO CONTEXTO DA PÁGINA.
//
// O botão "Baixar" de um anexo de aula faz a própria página pedir o arquivo (já com o login dela),
// montar um link temporário (blob:) com o nome original e "clicar" nele para o navegador salvar.
// Este script só age quando a extensão o liga (mensagem "hubla-arm"), logo antes de ELA clicar no
// "Baixar": nesse momento, em vez de deixar o navegador salvar o arquivo em Downloads, pega os bytes
// que a página já recebeu e os repassa à extensão, que os grava na sua pasta fixa. Não faz pedidos
// próprios, não lê credenciais e, desligado, não mexe em nada (o seu clique manual funciona normal).
(() => {
  if (window.__stashallHublaCapture) return;
  window.__stashallHublaCapture = true;

  let armed = false;
  const blobs = new Map(); // endereço blob: -> Blob (só enquanto ligado)

  const create = URL.createObjectURL;
  URL.createObjectURL = function (obj) {
    const url = create.apply(this, arguments);
    try {
      if (armed && obj instanceof Blob) blobs.set(url, obj);
    } catch (_) {}
    return url;
  };

  // Devolve true se o clique foi engolido (o arquivo foi repassado à extensão).
  function grab(a) {
    if (!armed || !(a instanceof HTMLAnchorElement) || !a.hasAttribute("download")) return false;
    const href = a.href || "";
    const blob = blobs.get(href);
    if (!blob) return false;
    blobs.delete(href);
    const name = a.getAttribute("download") || "";
    blob
      .arrayBuffer()
      .then((buffer) => window.postMessage({ stashall: "hubla-file", name, type: blob.type, buffer }, location.origin, [buffer]))
      .catch(() => window.postMessage({ stashall: "hubla-file", name, error: true }, location.origin));
    return true;
  }

  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (grab(this)) return;
    return click.apply(this, arguments);
  };

  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function (ev) {
    if (ev && ev.type === "click" && this instanceof HTMLAnchorElement && grab(this)) return true;
    return dispatch.apply(this, arguments);
  };

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.stashall !== "hubla-arm") return;
    armed = !!e.data.on;
    if (!armed) blobs.clear();
  });
})();
