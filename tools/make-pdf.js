// Gera portfolio.pdf a partir do index.html (uma página 16:9 por slide).
// Uso: node tools/make-pdf.js
const { chromium } = require('playwright');
const path = require('path');
(async () => {
  const root = path.resolve(__dirname, '..');
  const args = process.env.HTTPS_PROXY ? ['--proxy-server=' + process.env.HTTPS_PROXY, '--ignore-certificate-errors'] : [];
  const b = await chromium.launch({ args });
  const p = await b.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 3 });
  await p.goto('file://' + path.join(root, 'index.html'), { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(800);
  await p.evaluate(() => window.__prepPrint());
  // vídeos viram poster: espera todas as imagens carregarem
  await p.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 30000 });
  await p.emulateMedia({ media: 'print' });
  await p.pdf({ path: path.join(root, 'portfolio.pdf'), preferCSSPageSize: true, printBackground: true });
  await b.close();
  console.log('portfolio.pdf pronto');
})();
