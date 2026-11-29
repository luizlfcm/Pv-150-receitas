const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path'); const os = require('os');
// Teste de ponta a ponta da pagina /pagar (Playwright, celular 390x844 e 320x640), com a API do n8n simulada.
// Uso: NODE_PATH=$(npm root -g) node teste/teste-pagar.js [pasta-das-capturas]   (deve terminar em TUDO OK)
const ROOT = path.resolve(__dirname, '..'); const SC = process.argv[2] || path.join(os.tmpdir(), 'pagar-teste'); fs.mkdirSync(SC, { recursive: true });
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const srv = http.createServer((req, res) => {
  let p = req.url.split('?')[0]; if (p === '/') p = '/index.html'; else if (!path.extname(p)) p += '.html';
  const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
const QR = fs.readFileSync(path.join(__dirname, 'qr-exemplo.png')).toString('base64');
const CODIGO = '00020126580014br.gov.bcb.pix0136e60d8d8a-a00e-47dc-8352-82395ed582ab5204000053039865802BR5918EXEMPLO PULSO6014Rio de Janeiro62250521mpqrinter1911631141716304ABCD';
const TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
let falhas = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FALHOU ') + m); if (!c) falhas++; };
const API = 'https://n8n.luverisgroup.com.br/webhook/pagar-9d3e5a1c7b4f2086';

async function abrir(browser, base, w, h, respostas, query) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const pg = await ctx.newPage(); const erros = []; const chamadas = [];
  pg.on('pageerror', (e) => erros.push(String(e))); pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) erros.push(m.text()); });
  await pg.route('https://wa.me/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html>wa</html>' }));
  await pg.route(API + '**', async (r) => {
    const u = new URL(r.request().url()); chamadas.push(u.search);
    const fn = respostas.shift() || respostas.ultima; if (respostas.length === 0) respostas.ultima = fn;
    const res = typeof fn === 'function' ? fn(u) : fn;
    if (res === 'falha') return r.abort('failed');
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) });
  });
  await pg.addInitScript(() => { window.PAGAR_TEST = true; });
  await pg.route(/\/pagar(\?|$)/, async (r) => { const resp = await r.fetch(); let b = await resp.text(); b = b.replace('whatsapp: "5521988784380"', 'whatsapp: "5521988784380", intervalo: 600, contagem: 2'); r.fulfill({ response: resp, body: b }); });
  await pg.goto(base + '/pagar?t=' + (query || TOKEN), { waitUntil: 'load' });
  return { ctx, pg, erros, chamadas };
}
const rolagemLateral = (pg) => pg.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
const visivel = async (pg, id) => await pg.locator('#' + id).isVisible();

(async () => {
  await new Promise((r) => srv.listen(0, r)); const base = 'http://localhost:' + srv.address().port;
  const b = await chromium.launch();
  const pix = { ok: true, estado: 'aguardando', forma: 'pix', pacote: 'completo', valor: 19.99, segundos_restantes: 7100, qr_code: CODIGO, qr_base64: QR };

  // 1) Pix aguardando -> confirmado
  { const R = [pix, { ok: true, estado: 'aguardando', forma: 'pix', pacote: 'completo', valor: 19.99, segundos_restantes: 7096 }, { ok: true, estado: 'pago', forma: 'pix', pacote: 'completo', valor: 19.99, segundos_restantes: 7090 }];
    const { ctx, pg, erros, chamadas } = await abrir(b, base, 390, 844, R);
    await pg.waitForSelector('#v-pix:not([hidden])');
    ok(await visivel(pg, 'v-pix') && !(await visivel(pg, 'v-carregando')), 'Pix: mostra a tela do Pix depois de carregar');
    ok((await pg.locator('#v-pix [data-valor]').innerText()).replace(/\s/g, ' ') === 'R$ 19,99', 'Pix: valor R$ 19,99');
    ok((await pg.locator('#v-pix [data-produto]').innerText()) === 'Guia 150 Almoços Fitness + 3 bônus', 'Pix: nome do produto');
    ok((await pg.locator('#qr-img').getAttribute('src')).startsWith('data:image/png;base64,') && (await pg.locator('#qr-img').evaluate((i) => i.naturalWidth)) > 50, 'Pix: QR Code desenhado');
    ok((await pg.locator('#codigo').inputValue()) === CODIGO, 'Pix: copia e cola completo na caixa');
    ok(/^(1:)?\d{2}:\d{2}:?\d{0,2}$|^\d:\d{2}:\d{2}$/.test((await pg.locator('#relogio').innerText()).trim()), 'Pix: validade com relogio (' + (await pg.locator('#relogio').innerText()).trim() + ')');
    ok(/não precisa atualizar a página/.test(await pg.locator('#v-pix .nota').innerText()), 'Pix: aviso de que nao precisa atualizar a pagina');
    ok(/atualiza sozinho/.test(await pg.locator('#v-pix .aviso').innerText()), 'Pix: aviso "aguardando ... atualiza sozinho"');
    await pg.screenshot({ path: path.join(SC, 'pix-390.png'), fullPage: true });
    await pg.click('#btn-copiar'); const clip = await pg.evaluate(() => navigator.clipboard.readText());
    ok(clip === CODIGO && /copiado/i.test(await pg.locator('#btn-copiar-txt').innerText()), 'Pix: botao copia o codigo exato e confirma "Código copiado!"');
    ok(!(await rolagemLateral(pg)), 'Pix: sem rolagem lateral em 390 px');
    await pg.waitForSelector('#v-pago:not([hidden])', { timeout: 8000 }).catch(() => {});
    ok(await visivel(pg, 'v-pago') && /Pagamento confirmado/.test(await pg.locator('#v-pago h1').innerText()), 'Pix: quando o pedido vira pago, a tela mostra "Pagamento confirmado!"');
    await pg.screenshot({ path: path.join(SC, 'pago-390.png'), fullPage: true });
    ok(chamadas.length >= 2 && !/s=1/.test(chamadas[0]) && /s=1/.test(chamadas[1]), 'Pix: primeira chamada completa, as seguintes so de status (s=1)');
    await pg.waitForURL(/wa\.me/, { timeout: 6000 }).catch(() => {});
    ok(/^https:\/\/wa\.me\/5521988784380/.test(pg.url()), 'Pix pago: depois da contagem abre o WhatsApp do funil');
    ok(erros.length === 0, 'Pix: sem erros no console' + (erros.length ? ' ' + erros.join(' | ') : ''));
    await ctx.close(); }

  // 2) Pix em 320 px
  { const { ctx, pg } = await abrir(b, base, 320, 640, [pix]);
    await pg.waitForSelector('#v-pix:not([hidden])');
    ok(!(await rolagemLateral(pg)), 'Pix: sem rolagem lateral em 320 px'); await pg.screenshot({ path: path.join(SC, 'pix-320.png'), fullPage: true }); await ctx.close(); }

  // 3) cartao
  { const car = { ok: true, estado: 'aguardando', forma: 'cartao', pacote: 'airfryer', valor: 7.9, segundos_restantes: 7000, link_cartao: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=123-abc' };
    const { ctx, pg } = await abrir(b, base, 390, 844, [car]);
    await pg.waitForSelector('#v-cartao:not([hidden])');
    ok((await pg.locator('#btn-cartao').getAttribute('href')) === car.link_cartao, 'Cartao: botao leva ao checkout do Mercado Pago');
    ok((await pg.locator('#v-cartao [data-valor]').innerText()).replace(/\s/g, ' ') === 'R$ 7,90' && (await pg.locator('#v-cartao [data-produto]').innerText()) === '60 Receitas Air Fryer', 'Cartao: valor e produto do complemento');
    await pg.screenshot({ path: path.join(SC, 'cartao-390.png'), fullPage: true }); await ctx.close(); }

  // 4) cartao com link que nao e do Mercado Pago: botao escondido
  { const ruim = { ok: true, estado: 'aguardando', forma: 'cartao', pacote: 'completo', valor: 19.99, segundos_restantes: 7000, link_cartao: 'https://site-falso.example/pagar' };
    const { ctx, pg } = await abrir(b, base, 390, 844, [ruim]);
    await pg.waitForSelector('#v-cartao:not([hidden])');
    ok(!(await visivel(pg, 'btn-cartao')), 'Cartao: link fora do dominio do Mercado Pago nao vira botao'); await ctx.close(); }

  // 5) expirado, invalido, token ruim e sem conexao
  { const { ctx, pg } = await abrir(b, base, 390, 844, [{ ok: true, estado: 'expirado', forma: 'pix', pacote: 'completo', valor: 19.99, segundos_restantes: 0 }]);
    await pg.waitForSelector('#v-expirado:not([hidden])');
    ok(/expirou/.test(await pg.locator('#v-expirado h1').innerText()) && /text=Quero%20um%20novo%20Pix|text=Quero\+um\+novo\+Pix|Quero%20um%20novo%20Pix/.test(await pg.locator('#v-expirado [data-novo]').getAttribute('href')), 'Expirado: oferece pedir novo Pix pelo WhatsApp com texto pronto');
    await pg.screenshot({ path: path.join(SC, 'expirado-390.png') }); await ctx.close(); }
  { const { ctx, pg } = await abrir(b, base, 390, 844, [{ ok: false, estado: 'invalido' }]);
    await pg.waitForSelector('#v-invalido:not([hidden])'); ok(true, 'Invalido: a API diz que nao existe -> tela de link nao encontrado'); await ctx.close(); }
  { const { ctx, pg, chamadas } = await abrir(b, base, 390, 844, [pix], 'curto');
    await pg.waitForSelector('#v-invalido:not([hidden])'); await pg.waitForTimeout(300); ok(chamadas.length === 0, 'Token fora do formato: nem chama a API'); await ctx.close(); }
  { const { ctx, pg } = await abrir(b, base, 390, 844, ['falha', pix]);
    await pg.waitForSelector('#v-erro:not([hidden])', { timeout: 4000 }); ok(true, 'Sem conexao: mostra aviso e tenta de novo');
    await pg.waitForSelector('#v-pix:not([hidden])', { timeout: 9000 }); ok(true, 'Sem conexao: quando volta, mostra o Pix'); await ctx.close(); }
  { const { ctx, pg } = await abrir(b, base, 390, 844, [{ ok: true, estado: 'preparando', forma: 'pix', pacote: 'completo', valor: 19.99, segundos_restantes: 7000 }, pix]);
    await pg.waitForSelector('#v-pix:not([hidden])', { timeout: 6000 }); ok(true, 'Preparando: espera e mostra o Pix quando o codigo existe'); await ctx.close(); }

  await b.close(); srv.close();
  console.log('\nCapturas em', SC);
  console.log(falhas ? '\nHA FALHAS (' + falhas + ')' : '\nTUDO OK'); process.exit(falhas ? 1 : 0);
})();
