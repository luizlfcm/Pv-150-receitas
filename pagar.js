/* Pulso · página de pagamento. Lê o pedido pelo token (?t=...) na API do n8n, mostra Pix ou cartão e confirma sozinha.
   Nada aqui guarda dado pessoal: o token é o único identificador e só o n8n sabe de quem é o pedido. */
(function () {
  "use strict";
  var C = window.PAGAR || {};
  var $ = function (id) { return document.getElementById(id); };
  var VIEWS = ["carregando", "pix", "cartao", "pago", "expirado", "invalido", "erro"];
  var PRODUTOS = {
    basico: "Guia 150 Almoços Fitness + 3 bônus", completo: "Guia 150 Almoços Fitness + 3 bônus",
    airfryer: "60 Receitas Air Fryer", sobremesas: "60 Sobremesas Fitness", combo: "Combo Air Fryer + Sobremesas"
  };

  var params = new URLSearchParams(window.location.search);
  var token = String(params.get("t") || "").trim().toLowerCase();
  var voltouDoCartao = params.get("mp") === "1";

  var fim = 0, relogio = null, sondagem = null, tentativas = 0, ultimaForma = "", parado = false, abrir = null, inicio = Date.now();

  function mostrar(nome) {
    VIEWS.forEach(function (v) { var el = $("v-" + v); if (el) el.hidden = v !== nome; });
  }
  function dinheiro(v) { return "R$ " + Number(v).toFixed(2).replace(".", ","); }
  function zero(n) { return (n < 10 ? "0" : "") + n; }
  function wa(texto) {
    var n = String(C.whatsapp || "").replace(/\D/g, "");
    return "https://wa.me/" + n + (texto ? "?text=" + encodeURIComponent(texto) : "");
  }
  function preencher(d) {
    var prod = PRODUTOS[d.pacote] || "Guia de receitas";
    [].forEach.call(document.querySelectorAll("[data-valor]"), function (e) { e.textContent = dinheiro(d.valor); });
    [].forEach.call(document.querySelectorAll("[data-produto]"), function (e) { e.textContent = prod; });
  }
  function ligarLinks() {
    [].forEach.call(document.querySelectorAll("[data-voltar]"), function (a) {
      a.href = wa(a.hasAttribute("data-novo") ? (ultimaForma === "cartao" ? "Quero um novo link do cartão" : "Quero um novo Pix") : "");
      a.target = "_self"; a.rel = "noopener";
    });
  }

  // ----- API
  function buscar(soStatus) {
    var ctl = ("AbortController" in window) ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, 12000);
    var url = String(C.api || "") + "?t=" + encodeURIComponent(token) + (soStatus ? "&s=1" : "") + "&_=" + Date.now();
    return fetch(url, { cache: "no-store", signal: ctl ? ctl.signal : undefined, credentials: "omit" })
      .then(function (r) { clearTimeout(t); if (!r.ok) throw new Error("http " + r.status); return r.json(); })
      .catch(function (e) { clearTimeout(t); throw e; });
  }

  // ----- Pix
  function validadeRestante() {
    var s = Math.max(0, Math.round((fim - Date.now()) / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    $("relogio").textContent = (h > 0 ? h + ":" + zero(m) : zero(m)) + ":" + zero(ss);
    if (s <= 0) { clearInterval(relogio); relogio = null; sondar(true); }
  }
  function iniciarRelogio(seg) {
    if (!(seg > 0)) { $("validade").hidden = true; return; }
    fim = Date.now() + seg * 1000; $("validade").hidden = false;
    clearInterval(relogio); validadeRestante(); relogio = setInterval(validadeRestante, 1000);
  }
  function desenharPix(d) {
    preencher(d); ultimaForma = "pix";
    var ok = /^[A-Za-z0-9+\/=]{100,}$/.test(String(d.qr_base64 || ""));
    $("qr-caixa").hidden = !ok;
    if (ok) $("qr-img").src = "data:image/png;base64," + d.qr_base64;
    $("codigo").value = String(d.qr_code || "");
    iniciarRelogio(d.segundos_restantes);
    mostrar("pix");
  }

  // ----- cartão
  function linkSeguroMP(u) { return /^https:\/\/([a-z0-9-]+\.)*mercadopago\.com(\.br)?\//i.test(String(u || "")); }
  function desenharCartao(d) {
    preencher(d); ultimaForma = "cartao";
    var b = $("btn-cartao");
    if (linkSeguroMP(d.link_cartao)) { b.href = d.link_cartao; b.hidden = false; } else { b.hidden = true; }
    if (voltouDoCartao) $("aviso-cartao").lastChild.innerHTML = "Confirmando o seu pagamento… <strong>(atualiza sozinho)</strong>";
    mostrar("cartao");
  }

  // ----- resultado
  function pararTudo() { parado = true; clearInterval(relogio); clearTimeout(sondagem); }
  function pago(d) {
    pararTudo(); preencher(d); ligarLinks(); mostrar("pago");
    var seg = Number(C.contagem) || 8; $("redireciona").hidden = false; $("contagem").textContent = String(seg);
    abrir = setInterval(function () {
      seg -= 1; $("contagem").textContent = String(Math.max(seg, 0));
      if (seg <= 0) { clearInterval(abrir); window.location.href = wa(""); }
    }, 1000);
  }
  function aplicar(d, primeira) {
    if (!d || d.ok === false || d.estado === "invalido") { pararTudo(); ligarLinks(); return mostrar("invalido"); }
    ultimaForma = d.forma || ultimaForma;
    if (d.estado === "pago") return pago(d);
    if (d.estado === "expirado") { pararTudo(); ligarLinks(); return mostrar("expirado"); }
    if (d.estado === "preparando") { if (primeira) mostrar("carregando"); return; }
    if (primeira) { if (d.forma === "cartao") desenharCartao(d); else desenharPix(d); ligarLinks(); }
  }

  // ----- sondagem (a cada 4 s; mais devagar com a aba escondida ou depois de 3 min)
  function proximoIntervalo() {
    if (C.intervalo) return Number(C.intervalo);   // so para testes
    if (document.hidden) return 15000;
    return Date.now() - inicio > 180000 ? 10000 : 4000;
  }
  function sondar(agora) {
    if (parado) return;
    clearTimeout(sondagem);
    sondagem = setTimeout(function () {
      buscar(true).then(function (d) { aplicar(d, false); }).catch(function () {}).then(function () {
        if (!parado && Date.now() - inicio < 3 * 3600 * 1000) sondar(false);
      });
    }, agora ? 0 : proximoIntervalo());
  }

  // ----- início
  function carregar() {
    buscar(false).then(function (d) {
      tentativas = 0; aplicar(d, true);
      if (d && d.ok && (d.estado === "aguardando" || d.estado === "preparando")) {
        if (d.estado === "preparando") { setTimeout(carregar, 2000); return; }
        sondar(false);
      }
    }).catch(function () {
      tentativas += 1; mostrar("erro");
      setTimeout(carregar, Math.min(15000, 3000 * tentativas));
    });
  }

  function copiar() {
    var txt = $("codigo").value, rotulo = $("btn-copiar-txt");
    function feito(ok) {
      rotulo.textContent = ok ? "Código copiado!" : "Toque e segure no código para copiar";
      setTimeout(function () { rotulo.textContent = "Copiar código Pix"; }, 2600);
    }
    function antigo() {
      try { var t = $("codigo"); t.focus(); t.select(); t.setSelectionRange(0, 99999); feito(document.execCommand("copy")); }
      catch (e) { feito(false); }
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(function () { feito(true); }, antigo);
    else antigo();
  }

  $("btn-copiar").addEventListener("click", copiar);
  $("codigo").addEventListener("focus", function () { this.select(); });
  $("btn-tentar").addEventListener("click", function () { carregar(); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden && !parado) sondar(true); });

  ligarLinks();
  if (!/^[0-9a-f]{32}$/.test(token)) { parado = true; mostrar("invalido"); }
  else carregar();
})();
