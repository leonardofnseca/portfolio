// Gera as duas versões do PDF a partir do index.html (uma página 16:9 por slide), em duas camadas:
//   fundo  uma imagem por página com todo o visual do site (papel, texturas, auras, fotos, sombras,
//          mockups, rabiscos), capturada com o texto invisível. JPEG opaco, sem canal alfa.
//   texto  o texto de verdade por cima, na mesma posição: selecionável, pesquisável e com os links.
// Assim o PDF fica igual ao site em qualquer leitor (o Pré-Visualização do Mac desenha mal sombras,
// blur, máscaras e transparências feitas por código), sem tirar nenhum efeito.
//   portfolio-alta.pdf  fundo em 300 dpi (fotos a partir dos originais de img/originais/)
//   portfolio.pdf       fundo em 200 dpi, JPEG mais leve; é a que o site baixa (meta: menos de 5 MB)
// Precisa de: python3 com Pillow, e ffmpeg (pra capa dos vídeos sem poster).
// Uso: node tools/make-pdf.js
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const ALTA = path.join(root, 'portfolio-alta.pdf');
const COMPACTA = path.join(root, 'portfolio.pdf');
const LIMITE = 5e6;                           // meta da compacta: menos de 5 MB (5.000.000 bytes, como o Finder conta)
const W = 1280, H = 720;                      // tamanho da página do PDF (13,333 x 7,5 pol) em px de CSS
const DPI_ALTA = 300, Q_ALTA = 90;
const QUALIDADES = [85, 80, 75, 70];          // compacta: desce a qualidade primeiro...
const DPIS_COMPACTA = [200, 175, 150];        // ...e só depois a resolução
const mb = n => (n / 1e6).toFixed(2) + ' MB';

// servidor local: a página, as imagens em alta e os fundos na mesma origem
function servidor(tmp) {
  const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg',
    '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.ico': 'image/x-icon' };
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const f = u.startsWith('/__tmp/') ? path.join(tmp, path.basename(u)) : path.join(root, path.normalize(u === '/' ? '/index.html' : u));
    if (!f.startsWith(root) && !f.startsWith(tmp)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (e, d) => {
      if (e) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': tipos[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(d);
    });
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv)));
}

// estado do PDF que difere do site (decisões já tomadas): chat da BDA sem máscara, começando na
// etiqueta de ordem e indo até a borda de baixo do celular. A aura volta a ter o blur do site
// (o CSS de impressão do index.html tira o blur).
const CSS_PDF = `
  #msgs{-webkit-mask-image:none!important;mask-image:none!important;padding-top:0!important;bottom:0!important}
  .aura{filter:blur(2cqw)!important}`;

// camada de fundo: todo o texto invisível. A cor (color) fica como está porque bordas, contornos e
// desenhos em currentColor dependem dela; o que some é só o preenchimento do texto.
const CSS_FUNDO = `
  *,*::before,*::after,*::marker{-webkit-text-fill-color:transparent!important;-webkit-text-stroke-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important;caret-color:transparent!important}
  svg text,svg tspan{fill:transparent!important;stroke:transparent!important}`;

// camada de texto: só o texto. Fundos, sombras, bordas e contornos transparentes; imagens, svg e vídeo escondidos.
const CSS_TEXTO = `
  *,*::before,*::after{background:transparent!important;border-color:transparent!important;outline-color:transparent!important;
    box-shadow:none!important;text-shadow:none!important;filter:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;
    mix-blend-mode:normal!important;-webkit-mask:none!important;mask:none!important;column-rule-color:transparent!important}
  img,svg,video,canvas,picture,iframe{visibility:hidden!important}
  svg text,svg tspan{visibility:visible!important}
  .stage{isolation:isolate}
  img.pdf-fundo{visibility:visible!important;position:absolute!important;inset:0!important;width:100%!important;height:100%!important;
    z-index:-1!important;max-width:none!important;transform:none!important;opacity:1!important;display:block!important}`;

async function abrir(base, dsf, urlsAlta) {
  const args = ['--proxy-bypass-list=<-loopback>;127.0.0.1'];
  if (process.env.HTTPS_PROXY) args.push('--proxy-server=' + process.env.HTTPS_PROXY, '--ignore-certificate-errors');
  const b = await chromium.launch({ args });
  const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: dsf });
  // sem IntersectionObserver: rolar a página pra capturar não pode disparar o chat nem trocar a marca de "mesma mensagem"
  await p.addInitScript(() => { window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }; });
  await p.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(800);
  // estado final: classes de entrada, rabiscos desenhados, chat cheio, letreiros parados, vídeos como capa
  await p.evaluate(() => window.__prepPrint());
  await p.evaluate(urls => {
    document.querySelectorAll('.duo[data-img] > img').forEach(im => { const u = urls[im.parentElement.dataset.img]; if (u) im.src = u; });
  }, urlsAlta);
  await p.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 60000 });
  await p.emulateMedia({ media: 'print' });
  await p.addStyleTag({ content: CSS_PDF });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(300);
  return { b, p };
}

// antes de capturar: slide na tela, imagens decodificadas (são decoding=async) e dois quadros desenhados
const pronto = el => el.evaluate(async s => {
  s.scrollIntoView();
  await Promise.all([...s.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
});

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-'));
  // 1. fotos originais com o mesmo tratamento do site (duotone / cor), pra o fundo da alta ficar nítido
  const mapa = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf-alta.py'), tmp], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  const srv = await servidor(tmp);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const urlsAlta = Object.fromEntries(Object.keys(mapa).map(k => [k, `${base}/__tmp/${path.basename(mapa[k])}`]));

  const { b, p } = await abrir(base, DPI_ALTA / 96, urlsAlta);
  const slides = await p.$$('.slide');

  // 2. camada de fundo: cada slide em 300 dpi com o texto invisível
  const fundo = await p.addStyleTag({ content: CSS_FUNDO });
  await p.waitForTimeout(200);
  const pngs = [];
  for (let i = 0; i < slides.length; i++) {
    const f = path.join(tmp, `fundo-${String(i + 1).padStart(2, '0')}.png`);
    await pronto(slides[i]);
    await slides[i].screenshot({ path: f, animations: 'disabled', caret: 'hide' });
    pngs.push(f);
  }
  await fundo.evaluate(el => el.remove());
  await p.waitForTimeout(200);

  // JPEG opaco: alta em 300 dpi; compacta em 200 dpi (reduzida da captura de 300)
  const jpeg = (dpi, q, pref) => JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf-fundo.py'), String(dpi), String(q), path.join(tmp, pref), ...pngs], { encoding: 'utf8' }));

  // 3. camada de texto: só o texto, com cor sólida (sem transparência), por cima do fundo de cada página
  await p.addStyleTag({ content: CSS_TEXTO });
  const pdf = async (arquivo, jpgs) => {
    await p.evaluate(async urls => {
      const st = [...document.querySelectorAll('.slide > .stage')];
      await Promise.all(st.map((s, i) => new Promise(r => {
        let im = s.querySelector(':scope > img.pdf-fundo');
        if (!im) { im = new Image(); im.className = 'pdf-fundo'; im.alt = ''; s.prepend(im); }
        if (im.src === urls[i] && im.complete) return r();
        im.onload = im.onerror = r; im.src = urls[i];
      })));
    }, jpgs.map(f => `${base}/__tmp/${path.basename(f)}?${Date.now()}`));
    await p.pdf({ path: arquivo, preferCSSPageSize: true, printBackground: true });
  };

  // cores com transparência viram a cor sólida equivalente, calculada sobre o fundo onde o texto aparece
  const alta = jpeg(DPI_ALTA, Q_ALTA, 'alta');
  const solidas = await p.evaluate(async urls => {
    const out = [];
    const stages = [...document.querySelectorAll('.slide > .stage')];
    const rgba = s => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1]; };
    for (let si = 0; si < stages.length; si++) {
      const st = stages[si], sr = st.getBoundingClientRect();
      const img = await new Promise(r => { const im = new Image(); im.onload = () => r(im); im.src = urls[si]; });
      const k = img.naturalWidth / sr.width;
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
      const walker = document.createTreeWalker(st, NodeFilter.SHOW_TEXT);
      const els = new Set();
      while (walker.nextNode()) if (walker.currentNode.textContent.trim()) els.add(walker.currentNode.parentElement);
      for (const el of els) {
        const cs = getComputedStyle(el);
        if (cs.visibility !== 'visible' || cs.display === 'none') continue;
        if (/text/.test(cs.backgroundClip + cs.webkitBackgroundClip)) out.push({ aviso: 'background-clip:text', txt: el.textContent.trim().slice(0, 40) });
        const col = rgba(cs.webkitTextFillColor && cs.webkitTextFillColor !== cs.color ? cs.webkitTextFillColor : cs.color);
        let a = col ? col[3] : 1;
        for (let e = el; e && e !== document.documentElement; e = e.parentElement) a *= +getComputedStyle(e).opacity;
        if (a >= 0.999 || a <= 0) continue;
        // fundo atrás do texto: mediana dos pixels do fundo (sem texto) nas caixas do texto
        const R = [];
        for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { const rg = document.createRange(); rg.selectNodeContents(n); R.push(...rg.getClientRects()); }
        const px = [[], [], []];
        for (const r of R) {
          const x = Math.max(0, Math.round((r.left - sr.left) * k)), y = Math.max(0, Math.round((r.top - sr.top) * k));
          const w = Math.min(c.width - x, Math.round(r.width * k)), h = Math.min(c.height - y, Math.round(r.height * k));
          if (w < 1 || h < 1) continue;
          const d = ctx.getImageData(x, y, w, h).data;
          for (let i = 0; i < d.length; i += 16) { px[0].push(d[i]); px[1].push(d[i + 1]); px[2].push(d[i + 2]); }
        }
        if (!px[0].length) continue;
        const med = v => { v.sort((p, q) => p - q); return v[v.length >> 1]; };
        const bg = px.map(med);
        const sol = [0, 1, 2].map(i => Math.round(a * col[i] + (1 - a) * bg[i]));
        const css = `rgb(${sol.join(',')})`;
        el.style.setProperty('color', css, 'important');
        el.style.setProperty('-webkit-text-fill-color', css, 'important');
        out.push({ pag: si + 1, txt: el.textContent.trim().slice(0, 40), de: cs.color, alfa: +a.toFixed(3), sobre: `rgb(${bg.join(',')})`, vira: css });
      }
    }
    // tudo que tinha opacidade parcial passa a 1 (a cor do texto já foi ajustada acima)
    document.querySelectorAll('.slide *').forEach(e => { const o = +getComputedStyle(e).opacity; if (o > 0 && o < 1) e.style.setProperty('opacity', '1', 'important'); });
    return out;
  }, alta.map(f => `${base}/__tmp/${path.basename(f)}`));
  fs.writeFileSync(path.join(tmp, 'cores.json'), JSON.stringify(solidas, null, 1));
  if (process.env.PDF_CORES) console.log(JSON.stringify(solidas, null, 1));
  console.log(`cores com transparência trocadas por cor sólida: ${solidas.filter(s => !s.aviso).length}`);
  solidas.filter(s => s.aviso).forEach(s => console.warn(`::warning::${s.aviso}: "${s.txt}"`));

  await pdf(ALTA, alta);
  console.log(`portfolio-alta.pdf pronto (fundo ${DPI_ALTA} dpi, JPEG ${Q_ALTA}, ${mb(fs.statSync(ALTA).size)})`);

  let tam, q, dpi;
  fora: for (dpi of DPIS_COMPACTA) for (q of QUALIDADES) {
    await pdf(COMPACTA, jpeg(dpi, q, `comp-${dpi}-${q}`));
    tam = fs.statSync(COMPACTA).size;
    if (tam < LIMITE) break fora;
  }
  console.log(`portfolio.pdf pronto (fundo ${dpi} dpi, JPEG ${q}, ${mb(tam)})`);
  if (tam >= LIMITE) console.warn(`::warning::portfolio.pdf passou de 5 MB mesmo com ${dpi} dpi e JPEG ${q}`);

  await b.close();
  srv.close();
  if (process.env.PDF_TMP) console.log('arquivos temporários em ' + tmp); else fs.rmSync(tmp, { recursive: true, force: true });
})();
