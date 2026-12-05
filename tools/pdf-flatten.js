// Roda dentro da página, só na geração do PDF (tools/make-pdf.js). O site não usa.
// Troca os efeitos feitos por código, que cada leitor de PDF desenha de um jeito
// (pontinhos com radial-gradient repetido, aura com filter: blur, camada verde com
// mix-blend-mode), por imagens prontas e opacas com a mesma aparência, e tira o que
// só existe com transparência no PDF (sombras, máscara do chat, degradê dos rótulos).
window.__flattenForPdf = async (S = 4) => {
  const SS = S;
  // 0. sombras (box-shadow, drop-shadow) saem no PDF; o anel fino dos destaques do Instagram vira contorno.
  //    (lido antes do CSS abaixo, que zera todas as box-shadow)
  for (const el of document.querySelectorAll('.slide *')) {
    const cs = getComputedStyle(el);
    if (/drop-shadow/.test(cs.filter)) el.style.filter = cs.filter.replace(/drop-shadow\([^()]*(\([^()]*\)[^()]*)*\)/g, '').trim() || 'none';
    const ring = cs.boxShadow.match(/^(rgba?\([^)]*\)|#\w+) 0px 0px 0px ([\d.]+)px$/);
    if (ring) el.style.outline = `${ring[2]}px solid ${ring[1]}`;
  }
  const css = document.createElement('style');
  css.textContent = `
    .pdf-flat::after{display:none!important}
    .pdf-flat-b::before{display:none!important}
    .duo.has-img{background:#161616!important}
    .pdf-tex{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:block}
    .pdf-page{isolation:isolate;background:none!important}
    .pdf-page>img.pdf-tex{z-index:-1}
    .slide *,.slide *::before,.slide *::after{box-shadow:none!important;text-shadow:none!important}
    .pdf-msgs{-webkit-mask-image:none!important;mask-image:none!important;padding-top:0!important;bottom:0!important}
    .lane>b{background:none!important}`;
  document.head.appendChild(css);
  const loaded = img => img.complete && img.naturalWidth ? Promise.resolve() : new Promise(r => { img.onload = img.onerror = r; });
  const px = v => parseFloat(v) || 0;

  // pontinhos: mesmo tamanho, espaçamento e opacidade do CSS (radial-gradient(cor r, transparent r+.1px) a cada passo px)
  const dots = (ctx, w, h, step, r, color, alpha, S = SS) => {
    ctx.save();
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    for (let y = step / 2; y < h + step; y += step)
      for (let x = step / 2; x < w + step; x += step) { ctx.moveTo(x * S + r * S, y * S); ctx.arc(x * S, y * S, r * S, 0, Math.PI * 2); }
    ctx.fill();
    ctx.restore();
  };
  const afterDots = el => {
    const a = getComputedStyle(el, '::after');
    if (a.display === 'none' || a.content === 'none' || !/radial-gradient/.test(a.backgroundImage)) return null;
    const m = a.backgroundImage.match(/rgba?\(([^)]*)\)\s+([\d.]+)px/);
    const ch = m[1].split(',').map(Number);
    return { step: px(a.backgroundSize), r: px(m[2]) + .05, color: `rgb(${ch[0]},${ch[1]},${ch[2]})`, alpha: +a.opacity };
  };

  // 1. fotos: enquadramento, camada verde (multiply) e trama de pontinhos viram parte da própria imagem
  let fotos = 0;
  for (const img of document.querySelectorAll('.duo.has-img > img')) {
    const d = img.parentElement, W = d.clientWidth, H = d.clientHeight;
    if (!W || !H || !img.naturalWidth) continue;
    const cs = getComputedStyle(img), iw = img.naturalWidth, ih = img.naturalHeight;
    const [ox, oy] = cs.objectPosition.split(' ').map(v => px(v) / 100);
    const z = (img._frame && img._frame.zoom > 1) ? img._frame.zoom : 1;
    const s0 = Math.max(W / iw, H / ih), dw = iw * s0, dh = ih * s0;
    // resolução: a da foto original no tamanho em que aparece (mínimo 4x, máximo 8x o pixel da página, ~770 dpi)
    const k = Math.max(S, Math.min(8, 1 / (s0 * z)));
    const c = document.createElement('canvas');
    c.width = Math.round(W * k); c.height = Math.round(H * k);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    let x = (W - dw) * ox, y = (H - dh) * oy;
    const tx = W * ox, ty = H * oy;              // transform-origin igual ao object-position
    x = tx + (x - tx) * z; y = ty + (y - ty) * z;
    ctx.drawImage(img, x * k, y * k, dw * z * k, dh * z * k);
    const a = getComputedStyle(d, '::after');
    if (a.display !== 'none' && a.mixBlendMode === 'multiply') {
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = +a.opacity;
      ctx.fillStyle = a.backgroundColor;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
    } else {
      const t = afterDots(d);
      if (t) dots(ctx, W, H, t.step, t.r, t.color, t.alpha, k);
    }
    // degradê escuro do título dos stories (::before por cima da foto) também entra na imagem
    const bf = getComputedStyle(d, '::before');
    if (bf.content !== 'none' && bf.display !== 'none' && /linear-gradient/.test(bf.backgroundImage)) {
      const hh = px(bf.height), top = H - px(bf.bottom) - hh;
      const g = ctx.createLinearGradient(0, top * k, 0, (top + hh) * k);
      const cols = bf.backgroundImage.match(/rgba?\([^)]*\)/g);
      cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col));
      ctx.fillStyle = g;
      ctx.fillRect(0, top * k, c.width, hh * k);
      d.classList.add('pdf-flat-b');
    }
    img._frame = null;
    img.style.cssText = 'object-fit:fill;object-position:0 0;transform:none';
    img.src = c.toDataURL('image/jpeg', .95);
    d.classList.add('pdf-flat');
    fotos++;
  }

  // 2. fundo de cada página: cor, aura e pontinhos numa imagem só, opaca, atrás de todo o conteúdo
  //    (sem transparência nem máscara: o Pré-Visualização do Mac desenha essas como bloco cinza)
  const cache = {};
  const auraCanvas = (au, A) => {
    const cs = getComputedStyle(au), w = au.offsetWidth, h = au.offsetHeight;
    const blur = (cs.filter.match(/blur\(([\d.]+)px\)/) || [0, 0])[1] * 1 || au.closest('.stage').clientWidth / 100 * 2;
    const m = Math.ceil(blur * 3);
    const c = document.createElement('canvas');
    c.width = Math.round((w + 2 * m) * A); c.height = Math.round((h + 2 * m) * A);
    const ctx = c.getContext('2d');
    const R = Math.hypot(w, h) / 2;              // radial-gradient(circle) = até o canto mais distante
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R * A);
    const stops = [...cs.backgroundImage.matchAll(/(rgba?\([^)]*\)|transparent)\s+([\d.]+)%/g)];
    // transparente vira "verde com alfa 0", como o CSS (que mistura com alfa pré-multiplicado)
    const base = (stops[0][1].match(/\d+/g) || [126, 217, 87]).slice(0, 3).join(',');
    for (const [, col, pos] of stops) {
      const al = col === 'transparent' ? 0 : (col.match(/rgba\([^)]*,\s*([\d.]+)\)/) || [0, 1])[1] * 1;
      g.addColorStop(+pos / 100, `rgba(${base},${al})`);
    }
    ctx.filter = `blur(${blur * A}px)`;
    ctx.translate((m + w / 2) * A, (m + h / 2) * A);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, Math.min(w, h) / 2 * A, 0, Math.PI * 2); ctx.fill();
    return { c, m, op: +cs.opacity };
  };
  for (const st of document.querySelectorAll('.stage')) {
    const t = afterDots(st), W = st.clientWidth, H = st.clientHeight, bg = getComputedStyle(st).backgroundColor;
    const r0 = st.getBoundingClientRect();
    const aus = [...st.querySelectorAll(':scope > .aura')].map(au => {
      const r = au.getBoundingClientRect();
      return { au, x: r.left - r0.left, y: r.top - r0.top };
    });
    const k = [W, H, bg, t && [t.step, t.r, t.color, t.alpha], aus.map(a => [a.x, a.y, a.au.offsetWidth])].join('|');
    if (!cache[k]) {
      const c = document.createElement('canvas');
      c.width = Math.round(W * S); c.height = Math.round(H * S);
      const ctx = c.getContext('2d');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height);
      for (const a of aus) {
        const { c: ac, m, op } = auraCanvas(a.au, S);
        ctx.globalAlpha = op;
        ctx.drawImage(ac, (a.x - m) * S, (a.y - m) * S);
        ctx.globalAlpha = 1;
      }
      if (aus.length) {
        // ruído de ±1 nível na cor pra o degradê da aura não formar faixas
        const id = ctx.getImageData(0, 0, c.width, c.height), p = id.data;
        const b = (bg.match(/\d+/g) || []).map(Number);
        let seed = 1;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < p.length; i += 4) {
          if (p[i] === b[0] && p[i + 1] === b[1] && p[i + 2] === b[2]) continue;
          const n = rnd() - .5;
          p[i] = Math.round(p[i] + n); p[i + 1] = Math.round(p[i + 1] + n); p[i + 2] = Math.round(p[i + 2] + n);
        }
        ctx.putImageData(id, 0, 0);
      }
      if (t) dots(ctx, W, H, t.step, t.r, t.color, t.alpha);
      cache[k] = c.toDataURL('image/png');
    }
    const im = new Image();
    im.className = 'pdf-tex'; im.alt = ''; im.src = cache[k];
    st.prepend(im);
    aus.forEach(a => a.au.remove());
    st.classList.add('pdf-flat', 'pdf-page');
  }

  // 3. o que ainda dependia de transparência no PDF
  //    chat da BDA: sem máscara no topo e no pé, a conversa desde o começo, cortada pela borda do celular
  const ms = document.getElementById('msgs');
  if (ms) ms.classList.add('pdf-msgs');

  await Promise.all([...document.images].map(loaded));
  return fotos;
};
