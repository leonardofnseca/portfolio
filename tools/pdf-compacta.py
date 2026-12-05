#!/usr/bin/env python3
"""Versão compacta do PDF (usado por tools/make-pdf.js).

Abre portfolio-alta.pdf e mexe só nas imagens: cada uma é reduzida para
cerca de <dpi> no tamanho em que aparece na página e regravada como JPEG
com a qualidade pedida. Texto, formas, degradês e transparências ficam
como estão (o Ghostscript perdia o brilho verde das aberturas escuras).

Uso: python3 tools/pdf-compacta.py <entrada.pdf> <saida.pdf> <dpi> <qualidade>
"""
import io, math, sys
import pikepdf
from pikepdf import Name, PdfImage
from PIL import Image

Image.MAX_IMAGE_PIXELS = None


def mul(m, n):
    a, b, c, d, e, f = m
    A, B, C, D, E, F = n
    return [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F]


def walk(stream_owner, resources, ctm, ppi, seen):
    """Percorre o conteúdo guardando, para cada imagem, a maior resolução em que aparece."""
    xobjs = resources.get('/XObject', {}) if resources is not None else {}
    stack = []
    for operands, op in pikepdf.parse_content_stream(stream_owner):
        op = str(op)
        if op == 'q':
            stack.append(ctm)
        elif op == 'Q':
            ctm = stack.pop() if stack else ctm
        elif op == 'cm':
            ctm = mul([float(x) for x in operands], ctm)
        elif op == 'Do':
            x = xobjs.get(operands[0])
            if x is None:
                continue
            if x.get('/Subtype') == '/Image':
                w_pt = math.hypot(ctm[0], ctm[1]) or 1e-6
                h_pt = math.hypot(ctm[2], ctm[3]) or 1e-6
                r = max(int(x.Width) / (w_pt / 72), int(x.Height) / (h_pt / 72))
                key = x.objgen
                ppi[key] = max(ppi.get(key, 0), r)
            elif x.get('/Subtype') == '/Form' and x.objgen not in seen:
                m = [float(v) for v in x.get('/Matrix', [1, 0, 0, 1, 0, 0])]
                walk(x, x.get('/Resources', resources), mul(m, ctm), ppi, seen | {x.objgen})


def main():
    src, dst, dpi, q = sys.argv[1], sys.argv[2], float(sys.argv[3]), int(sys.argv[4])
    pdf = pikepdf.open(src)
    ppi = {}
    for page in pdf.pages:
        walk(page, page.obj.get('/Resources'), [1, 0, 0, 1, 0, 0], ppi, frozenset())
    done = 0
    for obj in pdf.objects:
        if not isinstance(obj, pikepdf.Stream) or obj.get('/Subtype') != '/Image' or obj.objgen not in ppi:
            continue
        if obj.get('/ImageMask') or int(obj.get('/BitsPerComponent', 8)) != 8:
            continue
        if obj.get('/Filter') != '/DCTDecode':
            continue  # texturas e auras (PNG sem perda) ficam como estão
        try:
            im = PdfImage(obj).as_pil_image()
        except Exception:
            continue
        if im.mode not in ('RGB', 'L'):
            im = im.convert('RGB')
        scale = min(1.0, dpi / ppi[obj.objgen])
        if scale < 1.0:
            im = im.resize((max(1, round(im.width * scale)), max(1, round(im.height * scale))), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, 'JPEG', quality=q, optimize=True)
        data = buf.getvalue()
        if scale == 1.0 and len(data) >= len(obj.read_raw_bytes()):
            continue  # já está pequena: não piora à toa
        obj.write(data, filter=Name.DCTDecode)
        obj.Width, obj.Height = im.width, im.height
        if '/DecodeParms' in obj:
            del obj['/DecodeParms']
        cs = obj.get('/ColorSpace')
        n = 3 if im.mode == 'RGB' else 1
        ok = cs in (('/DeviceRGB',) if n == 3 else ('/DeviceGray',)) or (
            isinstance(cs, pikepdf.Array) and cs[0] == '/ICCBased' and int(cs[1].get('/N', 0)) == n)
        if not ok:
            obj.ColorSpace = Name.DeviceRGB if n == 3 else Name.DeviceGray
        if '/Decode' in obj:
            del obj['/Decode']
        done += 1
    pdf.save(dst, compress_streams=True, object_stream_mode=pikepdf.ObjectStreamMode.generate)
    print(done)


if __name__ == '__main__':
    main()
