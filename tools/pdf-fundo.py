#!/usr/bin/env python3
"""Fundo das páginas do PDF (usado por tools/make-pdf.js; o site não usa).

Recebe as capturas dos slides (PNG, texto invisível) e grava cada uma como JPEG
opaco, sem canal alfa, na resolução pedida para a página de 13,333 x 7,5 pol.

Uso: python3 tools/pdf-fundo.py <dpi> <qualidade> <prefixo-de-saida> <captura.png>...
Imprime um JSON com a lista dos JPEGs gerados.
"""
import json, sys
sys.dont_write_bytecode = True
from PIL import Image

Image.MAX_IMAGE_PIXELS = None


def main():
    dpi, q, pref, pngs = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4:]
    size = (round(1280 / 96 * dpi), round(720 / 96 * dpi))
    out = []
    for i, f in enumerate(pngs, 1):
        im = Image.open(f)
        if im.mode != 'RGB':
            bg = Image.new('RGB', im.size, (241, 240, 236))
            bg.paste(im, mask=im.getchannel('A') if 'A' in im.getbands() else None)
            im = bg
        if im.size != size:
            im = im.resize(size, Image.LANCZOS)
        dest = f'{pref}-{i:02d}.jpg'
        im.save(dest, 'JPEG', quality=q, subsampling=2, optimize=True, progressive=True, dpi=(dpi, dpi))
        out.append(dest)
    print(json.dumps(out))


if __name__ == '__main__':
    main()
