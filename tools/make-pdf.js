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
  // o "leo" com textura vira imagem: motores de PDF desenham mal texto recortado sobre gradiente
  await p.evaluate(() => { const l = document.querySelector('.leo'); l.style.animation = 'none'; l.style.transition = 'none'; l.style.clipPath = 'none'; });
  await p.waitForTimeout(200);
  const shot = await p.locator('.leo').screenshot({ omitBackground: true });
  await p.evaluate(src => {
    const l = document.querySelector('.leo');
    l.style.cssText += `;background:url(${src}) 0 0/100% 100% no-repeat;-webkit-background-clip:border-box;background-clip:border-box`;
  }, 'data:image/png;base64,' + shot.toString('base64'));
  await p.emulateMedia({ media: 'print' });
  await p.pdf({ path: path.join(root, 'portfolio.pdf'), preferCSSPageSize: true, printBackground: true });
  await b.close();
  console.log('portfolio.pdf pronto');
})();
