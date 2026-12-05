// Gera as duas versões do PDF a partir do index.html (uma página 16:9 por slide).
//   portfolio-alta.pdf  texto em vetor, imagens originais de img/originais/ com o mesmo tratamento do site
//   portfolio.pdf       a mesma coisa com as imagens comprimidas (~150 dpi, JPEG ~80), é a que o site baixa
// Precisa de: python3 com Pillow e pikepdf, e ffmpeg. (O Ghostscript não serve: perde o brilho verde das aberturas.)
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
const LIMITE = 5 * 1024 * 1024;   // meta da compacta: menos de 5 MB
const DPI = 150;
const QUALIDADES = [80, 75, 70];  // desce só se passar do limite; abaixo de 70 não mexe sozinho
const mb = n => (n / 1024 / 1024).toFixed(2) + ' MB';

// servidor local: a página e as imagens em alta na mesma origem (o canvas precisa disso pra exportar)
function servidor(tmp) {
  const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg',
    '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.ico': 'image/x-icon' };
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const f = u.startsWith('/__alta/') ? path.join(tmp, path.basename(u)) : path.join(root, path.normalize(u === '/' ? '/index.html' : u));
    if (!f.startsWith(root) && !f.startsWith(tmp)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (e, d) => {
      if (e) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': tipos[path.extname(f).toLowerCase()] || 'application/octet-stream' });
      res.end(d);
    });
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv)));
}

async function alta() {
  // 1. imagens originais tratadas (duotone / cor) numa pasta temporária
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-alta-'));
  const mapa = JSON.parse(execFileSync('python3', [path.join(__dirname, 'pdf-alta.py'), tmp], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  const srv = await servidor(tmp);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const urls = Object.fromEntries(Object.keys(mapa).map(k => [k, `${base}/__alta/${k}.jpg`]));

  // 2. página no estado final, trocando cada imagem pela versão em alta
  const args = ['--proxy-bypass-list=<-loopback>;127.0.0.1'];
  if (process.env.HTTPS_PROXY) args.push('--proxy-server=' + process.env.HTTPS_PROXY, '--ignore-certificate-errors');
  const b = await chromium.launch({ args });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 4 });
  await p.goto(`${base}/index.html`, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(800);
  await p.evaluate(() => window.__prepPrint());
  const trocadas = await p.evaluate(urls => {
    let n = 0;
    document.querySelectorAll('.duo[data-img] > img').forEach(im => {
      const u = urls[im.parentElement.dataset.img];
      if (u) { im.src = u; n++; }
    });
    return n;
  }, urls);
  await p.waitForFunction(() => [...document.images].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 60000 });
  await p.emulateMedia({ media: 'print' });
  // 3. pontinhos, auras e camada verde viram imagens prontas (ver tools/pdf-flatten.js)
  await p.addScriptTag({ path: path.join(__dirname, 'pdf-flatten.js') });
  const fotos = await p.evaluate(() => window.__flattenForPdf(4));
  await p.pdf({ path: ALTA, preferCSSPageSize: true, printBackground: true });
  await b.close();
  srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`portfolio-alta.pdf pronto (${trocadas} imagens em alta, ${fotos} com efeitos aplicados na imagem, ${mb(fs.statSync(ALTA).size)})`);
}

function compacta(q) {
  // só as imagens mudam: ~150 dpi no tamanho em que aparecem e JPEG q (ver tools/pdf-compacta.py)
  execFileSync('python3', [path.join(__dirname, 'pdf-compacta.py'), ALTA, COMPACTA, String(DPI), String(q)], { stdio: ['ignore', 'ignore', 'inherit'] });
  return fs.statSync(COMPACTA).size;
}

(async () => {
  await alta();
  let tam, q;
  for (q of QUALIDADES) {
    tam = compacta(q);
    if (tam < LIMITE) break;
  }
  console.log(`portfolio.pdf pronto (${DPI} dpi, JPEG ${q}, ${mb(tam)})`);
  if (tam >= LIMITE) console.warn(`::warning::portfolio.pdf passou de 5 MB mesmo com JPEG ${q}`);
})();
