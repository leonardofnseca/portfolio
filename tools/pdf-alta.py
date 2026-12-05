#!/usr/bin/env python3
"""Imagens em alta para o PDF (usado por tools/make-pdf.js; o site não usa).

Para cada item de img/arquivos.json, pega o original em img/originais/,
aplica o mesmo tratamento do site (duotone ou cor original) sem reduzir a
resolução e salva um JPEG de alta qualidade na pasta indicada.
Vídeos viram o poster: a imagem com o mesmo nome, se existir, ou o frame
do vídeo original no mesmo ponto que o tools/prep-img.py usa.

Uso: python3 tools/pdf-alta.py <pasta-de-saida>
Imprime um JSON {chave: caminho} com o que gerou.
"""
import json, subprocess, sys, tempfile
sys.dont_write_bytecode = True
from pathlib import Path
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
prep = __import__('prep-img')

Image.MAX_IMAGE_PIXELS = None
QUALITY = 95


def original(key, video):
    exts = prep.VID_EXT if video else prep.IMG_EXT
    for f in sorted(prep.ORIG.glob(f'{key}.*')):
        if f.suffix.lower() in exts:
            return f
    return None


def frame(src):
    dur = float(prep.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(src)]).strip() or 1)
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d) / 'frame.png'
        prep.run(['ffmpeg', '-y', '-v', 'error', '-ss', f'{min(1.0, dur / 2):.2f}', '-i', str(src), '-frames:v', '1', str(tmp)])
        im = Image.open(tmp)
        im.load()
    return im


def main():
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    state = json.loads(prep.STATE.read_text())
    done, missing = {}, []
    for key, entry in state.items():
        if entry.get('type') == 'video':
            src = original(key, False)
            im = Image.open(src) if src else (frame(original(key, True)) if original(key, True) else None)
        else:
            src = original(key, False)
            im = Image.open(src) if src else None
        if im is None:
            missing.append(key)
            continue
        im = (prep.duotone if prep.is_duo(key) else prep.color)(im)
        dest = out / f'{key}.jpg'
        im.save(dest, 'JPEG', quality=QUALITY, subsampling=0, optimize=True)
        done[key] = str(dest)
    if missing:
        print('sem original (fica a versão do site): ' + ', '.join(missing), file=sys.stderr)
    print(json.dumps(done))


if __name__ == '__main__':
    main()
