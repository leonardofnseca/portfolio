// Roda dentro da página, só na geração do PDF (tools/make-pdf.js). O site não usa.
// Troca os efeitos feitos por código, que cada leitor de PDF desenha de um jeito
// (pontinhos com radial-gradient repetido, aura com filter: blur, camada verde com
// mix-blend-mode), por imagens prontas com a mesma aparência.
window.__flattenForPdf = async (S = 4) => {
  const SS = S;
  const css = document.createElement('style');
  css.textContent = `
    .pdf-flat::after{display:none!important}
    .pdf-flat-b::before{display:none!important}
    .pdf-bg{background:none!important}
    .pdf-bg>img.pdf-grad{position:absolute;inset:0;width:100%;height:100%;z-index:-1;display:block;pointer-events:none}
    .duo.has-img{background:#161616!important}
    .pdf-tex{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;display:block}
    .aura.pdf-flat{background:none!important;filter:none!important;opacity:1!important}
    .aura.pdf-flat>img{position:absolute;display:block;pointer-events:none}`;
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

  // 2. textura do papel e das aberturas escuras: uma imagem do tamanho da página (sem padrão repetido)
  const cache = {};
  for (const st of document.querySelectorAll('.stage')) {
    const t = afterDots(st);
    if (!t) continue;
    const W = st.clientWidth, H = st.clientHeight, k = [W, H, t.step, t.r, t.color, t.alpha].join();
    if (!cache[k]) {
      const c = document.createElement('canvas');
      c.width = Math.round(W * S); c.height = Math.round(H * S);
      dots(c.getContext('2d'), W, H, t.step, t.r, t.color, t.alpha);
      cache[k] = c.toDataURL('image/png');
    }
    const im = new Image();
    im.className = 'pdf-tex'; im.alt = ''; im.src = cache[k];
    st.appendChild(im);
    st.classList.add('pdf-flat');
  }

  // 3. auras: o mesmo radial-gradient + blur + opacidade, desenhado numa imagem
  const auras = {};
  for (const au of document.querySelectorAll('.aura')) {
    const cs = getComputedStyle(au), w = au.offsetWidth, h = au.offsetHeight;
    const blur = (cs.filter.match(/blur\(([\d.]+)px\)/) || [0, 0])[1] * 1 || st2cqw(au) * 2;
    const m = Math.ceil(blur * 3), A = 1.5;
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
    // ruído de 1 nível na transparência pra não formar faixas no degradê
    // a cor fica constante (só a transparência varia), pra imagem ficar leve e igual nas cinco aberturas
    const k = [w, h, blur, cs.opacity, cs.backgroundImage].join();
    if (!auras[k]) {
      const id = ctx.getImageData(0, 0, c.width, c.height), p = id.data, op = +cs.opacity;
      const rgb = base.split(',').map(Number);
      let seed = 1;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < p.length; i += 4) {
        p[i] = rgb[0]; p[i + 1] = rgb[1]; p[i + 2] = rgb[2];
        p[i + 3] = p[i + 3] ? Math.max(0, Math.min(255, Math.round(p[i + 3] * op + rnd() - .5))) : 0;
      }
      ctx.putImageData(id, 0, 0);
      auras[k] = c.toDataURL('image/png');
    }
    const im = new Image();
    im.alt = ''; im.src = auras[k];
    im.style.cssText = `left:${-m}px;top:${-m}px;width:${w + 2 * m}px;height:${h + 2 * m}px`;
    au.appendChild(im);
    au.classList.add('pdf-flat');
  }
  function st2cqw(el) { return el.closest('.stage').clientWidth / 100; }

  // 4. outros fundos em degradê com transparência (rótulos do repertório): imagem pronta atrás do texto
  for (const el of document.querySelectorAll('.lane > b')) {
    const cs = getComputedStyle(el);
    if (!/linear-gradient/.test(cs.backgroundImage)) continue;
    const W = el.offsetWidth, H = el.offsetHeight, A = 2;
    const c = document.createElement('canvas');
    c.width = Math.round(W * A); c.height = Math.round(H * A);
    const ctx = c.getContext('2d');
    // linear-gradient(90deg, cor1 X, cor2): sólido até X, depois some
    const m = cs.backgroundImage.match(/(rgba?\([^)]*\))\s*(?:calc\(100% - ([\d.]+)px\)|([\d.]+)px)?\s*,\s*(rgba?\([^)]*\))/);
    const stop = m[2] ? W - px(m[2]) : (m[3] ? px(m[3]) : 0);
    const g = ctx.createLinearGradient(0, 0, c.width, 0);
    const rgb = (m[1].match(/\d+/g) || []).slice(0, 3).join(',');
    g.addColorStop(0, `rgba(${rgb},1)`); g.addColorStop(Math.max(0, Math.min(1, stop / W)), `rgba(${rgb},1)`); g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, c.width, c.height);
    const im = new Image();
    im.className = 'pdf-grad'; im.alt = ''; im.src = c.toDataURL('image/png');
    el.prepend(im);
    el.classList.add('pdf-bg');
  }

  // 5. máscara em degradê (topo e pé do chat da BDA): vira uma imagem de máscara pronta
  for (const el of document.querySelectorAll('.slide *')) {
    const cs = getComputedStyle(el), mi = cs.maskImage || cs.webkitMaskImage;
    if (!mi || !/^linear-gradient\(/.test(mi)) continue;
    const H = el.offsetHeight, W = el.offsetWidth;
    if (!W || !H) continue;
    const parts = [], body = mi.slice(16, -1);
    let depth = 0, cur = '';
    for (const ch of body) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur.trim()); cur = ''; } else cur += ch; }
    parts.push(cur.trim());
    const pos = t => { if (!t) return null; let m;
      if ((m = t.match(/^calc\(100% - ([\d.]+)px\)$/))) return H - +m[1];
      if ((m = t.match(/^([\d.]+)px$/))) return +m[1];
      if ((m = t.match(/^([\d.]+)%$/))) return H * m[1] / 100; return null; };
    const stops = parts.map(pt => { const m = pt.match(/^(rgba?\([^)]*\))\s*(.*)$/); const al = (m[1].match(/rgba\([^)]*,\s*([\d.]+)\)/) || [0, 1])[1] * 1; return [al, pos(m[2])]; });
    if (stops[0][1] == null) stops[0][1] = 0;
    if (stops[stops.length - 1][1] == null) stops[stops.length - 1][1] = H;
    const c = document.createElement('canvas'), A = 2;
    c.width = Math.max(1, Math.round(W)); c.height = Math.round(H * A);
    const ctx = c.getContext('2d'), g = ctx.createLinearGradient(0, 0, 0, c.height);
    for (const [al, y] of stops) g.addColorStop(Math.max(0, Math.min(1, y / H)), `rgba(0,0,0,${al})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, c.width, c.height);
    const url = `url(${c.toDataURL('image/png')})`;
    for (const k of ['maskImage', 'webkitMaskImage']) el.style[k] = url;
    for (const k of ['maskSize', 'webkitMaskSize']) el.style[k] = '100% 100%';
    for (const k of ['maskRepeat', 'webkitMaskRepeat']) el.style[k] = 'no-repeat';
  }

  await Promise.all([...document.images].map(loaded));
  return fotos;
};
