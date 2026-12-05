#!/usr/bin/env python3
"""Prepara as imagens e vídeos da pasta img/ para o site.

O que faz, nesta ordem:
1. Arruma os nomes: tira prefixos "img/", "img:" e extensões duplicadas
   (fokus-produto.jpg.jpg), põe tudo em minúsculas e move os originais
   para img/originais/.
2. Imagens (jpg, jpeg, png, heic, webp): capa, polaroids, miniaturas dos
   cases e a página "o resto" levam o duotone verde e preto; as outras ficam na cor original (o site põe uma
   camada verde leve por cima). Em todas:
   mantém a imagem inteira (lado maior até 2000 px) e comprime
   (até 300 KB nas grandes, até 150 KB nas outras). Saída: img/<nome>.jpg
3. Vídeos (mov, mp4, m4v): cor original, até 720 px de largura, H.264 sem áudio,
   menos de 3 MB. Saída: img/<nome>.mp4 e um poster img/<nome>.jpg
   (se existir uma imagem com o mesmo nome, ela vira o poster).
3b. Tira os metadados (GPS, modelo do celular, datas, software) de todos os
   originais e das saídas, sem recomprimir: usa o exiftool e guarda só a
   orientação e o perfil de cor, que mudam como a imagem aparece.
4. Se existir enquadramentos.json na pasta do projeto, aplica a posição e
   o zoom de cada arquivo.
5. Gera img/arquivos.js, a lista que o site lê.

Só reprocessa o que mudou. Uso: python3 tools/prep-img.py
"""
import hashlib, json, re, shutil, subprocess, sys
from pathlib import Path
from PIL import Image, ImageOps

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
except ImportError:
    pillow_heif = None

ROOT = Path(__file__).resolve().parent.parent
IMG = ROOT / 'img'
ORIG = IMG / 'originais'
STATE = IMG / 'arquivos.json'
FRAMES = ROOT / 'enquadramentos.json'
IMG_EXT = {'.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp'}
VID_EXT = {'.mov', '.mp4', '.m4v'}
BIG = {'capa', 'bda-sellflux', 'presto-hero', 'presto-gifting', 'presto-lgo-advisors', 'fokus-produto',
       'polaroid-feira', 'polaroid-shooting', 'polaroid-editando'}
GREEN = (126, 217, 87)  # #7ED957
VERSION = 3  # muda quando o processamento muda, pra refazer tudo
# duotone: capa, polaroids, miniaturas dos cases e a página "o resto"; o resto sai na cor original
def is_duo(key):
    return key == 'capa' or key.split('-')[0] in ('polaroid', 'sumario', 'resto')

def sha(path):
    h = hashlib.sha1()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()[:16]

def clean_name(name):
    """'img:sumario-bda.JPG.jpg' -> ('sumario-bda', '.jpg')"""
    n = name.strip()
    n = re.sub(r'^(img\s*[/:：∕⁄_\-]\s*)+', '', n, flags=re.I)
    ext = ''
    while True:
        suf = Path(n).suffix.lower()
        if suf in IMG_EXT | VID_EXT:
            ext = ext or suf
            n = n[: -len(suf)]
        else:
            break
    key = re.sub(r'\s+', '-', n.strip()).lower()
    if ext == '.jpeg':
        ext = '.jpg'
    return key, ext

def load_state():
    if STATE.exists():
        return json.loads(STATE.read_text())
    return {}

def gather(state):
    """Move tudo que for original novo para img/originais/ com nome limpo."""
    ORIG.mkdir(exist_ok=True)
    outputs = {o: h for k, v in state.items() for o, h in v.get('out', {}).items()}
    moved = []
    for f in sorted(p for p in IMG.rglob('*') if p.is_file()):
        if ORIG in f.parents:
            continue
        rel = f.relative_to(IMG).as_posix()
        if f.suffix.lower() not in IMG_EXT | VID_EXT and not re.search(r'\.(jpe?g|png|heic|heif|webp|mov|mp4|m4v)$', f.name, re.I):
            continue
        if rel in outputs and sha(f) == outputs[rel]:
            continue  # já é um arquivo processado
        # "img/img/x.jpg" vira "x.jpg"
        key, ext = clean_name(f.name)
        if not key or not ext:
            continue
        dest = ORIG / f'{key}{ext}'
        kind = 'video' if ext in VID_EXT else 'image'
        # um original por tipo e por nome: o novo substitui o antigo
        for old in ORIG.glob(f'{key}.*'):
            if (old.suffix.lower() in VID_EXT) == (kind == 'video'):
                old.unlink()
        shutil.move(str(f), dest)
        strip_meta(dest)
        moved.append((rel, dest.name))
    for d in sorted((p for p in IMG.rglob('*') if p.is_dir() and p != ORIG and ORIG not in p.parents), reverse=True):
        if not any(d.iterdir()):
            d.rmdir()
    return moved

EXIFTOOL = shutil.which('exiftool')
_warned = []

def strip_meta(path):
    """Remove EXIF/XMP/IPTC/QuickTime (GPS, aparelho, datas, software) sem recomprimir.
    Fica só a orientação (fotos) e o perfil de cor. Devolve o hash de antes se o arquivo mudou."""
    if not EXIFTOOL:
        if not _warned:
            print('  aviso: instale o exiftool para tirar GPS e metadados das fotos (apt install libimage-exiftool-perl)')
            _warned.append(1)
        return None
    before = sha(path)
    cmd = [EXIFTOOL, '-q', '-q', '-m', '-overwrite_original', '-P', '-all=', '--icc_profile:all']
    if path.suffix.lower() not in VID_EXT:
        cmd += ['-tagsfromfile', '@', '-exif:Orientation']
    subprocess.run(cmd + [str(path)], capture_output=True)
    return before if sha(path) != before else None

def color(im):
    return ImageOps.exif_transpose(im).convert('RGB')

def duotone(im):
    im = ImageOps.exif_transpose(im).convert('L')
    lut = [max(0, min(255, round(((v - 128) * 1.15 + 128) * 1.05))) for v in range(256)]
    im = im.point(lut)
    return Image.merge('RGB', [im.point(lambda v, c=c: round(v * c / 255)) for c in GREEN])

def save_jpg(im, dest, budget_kb, max_side=2000):
    im = im.copy()
    im.thumbnail((max_side, max_side), Image.LANCZOS)
    scale = 1.0
    base = im
    while True:
        for q in (86, 80, 74, 68, 62):
            im.save(dest, 'JPEG', quality=q, optimize=True, progressive=True)
            if dest.stat().st_size <= budget_kb * 1024:
                return im.size, q
        scale *= .85
        im = base.resize((max(1, round(base.width * scale)), max(1, round(base.height * scale))), Image.LANCZOS)

def run(cmd):
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError(p.stderr.strip().splitlines()[-1] if p.stderr.strip() else 'ffmpeg falhou')
    return p.stdout

def video(src, dest_mp4, dest_poster, poster_src, budget_kb, duo):
    dur = float(run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(src)]).strip() or 1)
    mix = 'colorchannelmixer=rr={:.3f}:rg=0:rb=0:gr=0:gg={:.3f}:gb=0:br=0:bg=0:bb={:.3f}'.format(*(c / 255 for c in GREEN))
    vf = f"scale='min(720,iw)':-2,format=gray,eq=contrast=1.15:brightness=0.02,format=rgb24,{mix},format=yuv420p" if duo else "scale='min(720,iw)':-2,format=yuv420p"
    kbps = min(1800, int(2.75 * 8 * 1024 / max(dur, .5)))
    for _ in range(4):
        run(['ffmpeg', '-y', '-v', 'error', '-i', str(src), '-vf', vf, '-an', '-c:v', 'libx264', '-preset', 'slow',
             '-profile:v', 'high', '-b:v', f'{kbps}k', '-maxrate', f'{int(kbps * 1.3)}k', '-bufsize', f'{kbps * 2}k',
             '-map_metadata', '-1', '-movflags', '+faststart', str(dest_mp4)])
        if dest_mp4.stat().st_size < 3 * 1024 * 1024:
            break
        kbps = int(kbps * .75)
    if poster_src:
        im = Image.open(poster_src)
    else:
        tmp = dest_poster.with_suffix('.frame.png')
        run(['ffmpeg', '-y', '-v', 'error', '-ss', f'{min(1.0, dur / 2):.2f}', '-i', str(src), '-frames:v', '1', str(tmp)])
        im = Image.open(tmp)
        im.load()
        tmp.unlink()
    size, _ = save_jpg((duotone if duo else color)(im), dest_poster, budget_kb)
    return size, dur

def main():
    state = load_state()
    moved = gather(state)
    for a, b in moved:
        print(f'  original: {a} -> originais/{b}')
    # originais e saídas que ainda tiverem metadados: limpa e lembra o hash antigo, pra não reprocessar à toa
    was = {}
    for f in sorted(p for p in IMG.rglob('*') if p.is_file() and p.suffix.lower() in IMG_EXT | VID_EXT):
        old_hash = strip_meta(f)
        if old_hash:
            was[f.relative_to(IMG).as_posix()] = old_hash
    groups = {}
    for f in sorted(ORIG.iterdir()):
        key, ext = clean_name(f.name)
        kind = 'video' if ext in VID_EXT else 'image'
        groups.setdefault(key, {})[kind] = f
    frames = json.loads(FRAMES.read_text()) if FRAMES.exists() else {}
    errors, done, skipped = [], [], []
    new_state = {}
    for key, g in groups.items():
        budget = 300 if key in BIG else 150
        srcs = [g[k] for k in ('image', 'video') if k in g]
        src_hash = f'v{VERSION}:' + ':'.join(sha(s) for s in srcs)
        src_was = f'v{VERSION}:' + ':'.join(was.get(s.relative_to(IMG).as_posix()) or sha(s) for s in srcs)
        old = state.get(key, {})
        outs_ok = old.get('src') in (src_hash, src_was) and all(
            (IMG / o).exists() and h in (sha(IMG / o), was.get(o)) for o, h in old.get('out', {}).items())
        try:
            if outs_ok:
                entry = old
                skipped.append(key)
            elif 'video' in g:
                mp4, poster = IMG / f'{key}.mp4', IMG / f'{key}.jpg'
                size, dur = video(g['video'], mp4, poster, g.get('image'), budget, is_duo(key))
                entry = {'type': 'video', 'file': mp4.name, 'poster': poster.name, 'w': size[0], 'h': size[1]}
                done.append(f'{key}: vídeo {dur:.0f}s, {mp4.stat().st_size // 1024} KB + poster {poster.stat().st_size // 1024} KB')
            else:
                out = IMG / f'{key}.jpg'
                size, q = save_jpg((duotone if is_duo(key) else color)(Image.open(g['image'])), out, budget)
                entry = {'type': 'image', 'file': out.name, 'w': size[0], 'h': size[1]}
                done.append(f'{key}: {size[0]}x{size[1]}, {out.stat().st_size // 1024} KB')
            entry = {k: v for k, v in entry.items() if k not in ('src', 'out', 'frame')}
            entry['src'] = src_hash
            outs = [entry['file']] + ([entry['poster']] if entry.get('poster') else [])
            for o in outs:
                strip_meta(IMG / o)
            entry['out'] = {o: sha(IMG / o) for o in outs}
            fr = frames.get(entry['file']) or (frames.get(entry.get('poster')) if entry.get('poster') else None) or old.get('frame')
            if fr:
                entry['frame'] = {'x': float(fr.get('x', 50)), 'y': float(fr.get('y', 50)), 'zoom': float(fr.get('zoom', 1))}
            new_state[key] = entry
        except Exception as e:  # segue com os outros
            errors.append(f'{key}: {e}')
    # remove saídas de nomes que não existem mais
    keep = {o for v in new_state.values() for o in v['out']}
    for v in state.values():
        for o in v.get('out', {}):
            if o not in keep and (IMG / o).exists():
                (IMG / o).unlink()
    STATE.write_text(json.dumps(new_state, indent=1, ensure_ascii=False) + '\n')
    public = {k: {x: v[x] for x in ('type', 'file', 'poster', 'w', 'h', 'frame') if x in v} for k, v in new_state.items()}
    (IMG / 'arquivos.js').write_text('// gerado por tools/prep-img.py, não editar à mão\nwindow.IMGS = ' + json.dumps(public, indent=1, ensure_ascii=False) + ';\n')
    print(f'processados: {len(done)} · sem mudança: {len(skipped)} · erros: {len(errors)}')
    for d in done:
        print('  ok   ', d)
    for e in errors:
        print('  ERRO ', e)
    if pillow_heif is None and any(f.suffix.lower() in ('.heic', '.heif') for f in ORIG.iterdir()):
        print('  aviso: instale pillow-heif para converter HEIC (pip install pillow-heif)')
    return 1 if errors else 0

if __name__ == '__main__':
    sys.exit(main())
