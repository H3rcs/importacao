"""Imagens da identidade visual usadas no gêmeo digital (placas, cabeçalho, painel, legenda, céu).

O logo NÃO fica no repositório: é passado na hora de gerar o modelo (--logo arquivo.png).
Sem logo, as placas saem com um texto neutro.
"""
import os

from PIL import Image, ImageDraw, ImageFont

FONT_PATHS = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    'C:/Windows/Fonts/arialbd.ttf',
]
FONT_REG = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
    'C:/Windows/Fonts/arial.ttf',
]


def font(size, bold=True):
    for p in (FONT_PATHS if bold else FONT_REG):
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default(size=size)


def parse_cores(txt):
    """'R,G,B;R,G,B;R,G,B' -> (principal, destaque1, destaque2)."""
    cs = [tuple(int(v) for v in c.split(',')) for c in txt.split(';')]
    return cs[0], cs[1], cs[2]


def _logo_fit(logo, w, h):
    lg = logo.copy()
    lg.thumbnail((w, h), Image.LANCZOS)
    return lg


def _centered(d, xy_box, text, f, fill):
    x0, y0, x1, y1 = xy_box
    bb = d.textbbox((0, 0), text, font=f)
    d.text((x0 + (x1 - x0 - (bb[2] - bb[0])) / 2 - bb[0], y0 + (y1 - y0 - (bb[3] - bb[1])) / 2 - bb[1]), text, font=f, fill=fill)


def make_images(outdir, logo_path=None, cores=((14, 61, 140), (0, 150, 70), (250, 200, 0)),
                titulo='Gêmeo digital do CD', subtitulo='turno simulado no WMS · dados fictícios',
                legenda=(), autor=''):
    """Gera as imagens em outdir. Devolve dict nome -> (arquivo relativo à pasta do modelo, largura, altura)."""
    os.makedirs(outdir, exist_ok=True)
    azul, verde, amarelo = cores
    logo = Image.open(logo_path).convert('RGBA') if logo_path and os.path.exists(logo_path) else None
    out = {}

    # Placa 3:1 (baú dos caminhões, parede do galpão, totem e piso do pátio)
    W, H = 1200, 400
    im = Image.new('RGB', (W, H), azul)
    d = ImageDraw.Draw(im)
    d.rectangle([0, H - 56, W, H - 28], fill=verde)
    d.rectangle([0, H - 28, W, H], fill=amarelo)
    if logo:
        lg = _logo_fit(logo, W - 120, H - 56 - 50)
        im.paste(lg, ((W - lg.width) // 2, (H - 56 - lg.height) // 2), lg)
    else:
        _centered(d, (0, 40, W, 200), 'CENTRO DE DISTRIBUIÇÃO', font(78), (255, 255, 255))
        _centered(d, (0, 200, W, 320), 'FEIRA DE SANTANA · BA', font(54, False), (255, 255, 255))
    im.save(os.path.join(outdir, 'placa.png'))
    out['placa'] = ('imagens/placa.png', W, H)

    # Cabeçalho da tela
    W, H = 1500, 66
    im = Image.new('RGBA', (W, H), azul + (255,))
    d = ImageDraw.Draw(im)
    for x in range(W):  # leve degradê
        k = 1 - 0.35 * x / W
        d.line([(x, 0), (x, H - 9)], fill=tuple(int(c * k) for c in azul) + (255,))
    d.rectangle([0, H - 9, W, H - 5], fill=verde + (255,))
    d.rectangle([0, H - 5, W, H], fill=amarelo + (255,))
    x = 16
    if logo:
        lg = _logo_fit(logo, 230, H - 18)
        im.paste(lg, (x, (H - 9 - lg.height) // 2), lg)
        x += lg.width + 22
        d.line([(x - 11, 12), (x - 11, H - 21)], fill=(255, 255, 255, 140), width=2)
    d.text((x, 9), titulo, font=font(26), fill=(255, 255, 255, 255))
    d.text((x, 38), subtitulo, font=font(15, False), fill=(215, 225, 245, 255))
    if autor:   # assinatura do autor, à direita, antes do relógio
        f1, f2 = font(13, False), font(17)
        t1, t2 = 'Projeto e desenvolvimento', autor
        xr = W - 190
        d.text((xr - d.textlength(t1, font=f1), 11), t1, font=f1, fill=(200, 212, 238, 255))
        d.text((xr - d.textlength(t2, font=f2), 30), t2, font=f2, fill=(255, 255, 255, 255))
        d.line([(xr + 14, 12), (xr + 14, H - 21)], fill=(255, 255, 255, 140), width=2)
    im.save(os.path.join(outdir, 'cabecalho.png'))
    out['cabecalho'] = ('imagens/cabecalho.png', W, H)

    # Cartão translúcido dos indicadores
    W, H = 700, 112
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, W - 1, H - 1], radius=14, fill=(12, 24, 52, 205))
    d.rounded_rectangle([0, 0, 9, H - 1], radius=4, fill=amarelo + (255,))
    im.save(os.path.join(outdir, 'painel.png'))
    out['painel'] = ('imagens/painel.png', W, H)

    # Legenda com amostras de cor
    if legenda:
        f = font(15, False)
        widths = [d.textlength(n, font=f) for n, _ in legenda]
        W = int(24 + sum(w + 44 for w in widths))
        H = 34
        im = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.rounded_rectangle([0, 0, W - 1, H - 1], radius=10, fill=(255, 255, 255, 225))
        x = 12
        for (n, rgb), w in zip(legenda, widths):
            d.rounded_rectangle([x, 9, x + 16, 25], radius=3, fill=tuple(rgb) + (255,))
            d.text((x + 22, 8), n, font=f, fill=(30, 35, 50, 255))
            x += w + 44
        im.save(os.path.join(outdir, 'legenda.png'))
        out['legenda'] = ('imagens/legenda.png', W, H)

    # Céu (fundo da câmera)
    W, H = 2048, 1024
    im = Image.new('RGB', (W, H))
    d = ImageDraw.Draw(im)
    for y in range(H):
        t = y / (H - 1)
        if t < 0.5:   # metade de cima: azul do céu clareando até o horizonte
            k = t / 0.5
            c = (int(70 + 150 * k), int(130 + 105 * k), int(205 + 45 * k))
        else:         # abaixo do horizonte: campo verde ao longe
            k = (t - 0.5) / 0.5
            c = (int(150 - 40 * k), int(170 - 30 * k), int(140 - 50 * k))
        d.line([(0, y), (W, y)], fill=c)
    im.save(os.path.join(outdir, 'ceu.jpg'), quality=88)
    out['ceu'] = ('imagens/ceu.jpg', W, H)
    return out


def placa_rua(outdir, nome, texto, rgb, faixa=(250, 200, 0)):
    """Placa de identificação de rua (texto branco sobre a cor do depósito). Devolve o caminho relativo."""
    W, H = 360, 120
    im = Image.new('RGB', (W, H), tuple(int(c * 0.85) for c in rgb))
    d = ImageDraw.Draw(im)
    d.rectangle([0, H - 12, W, H], fill=faixa)
    _centered(d, (0, 0, W, H - 12), texto, font(64), (255, 255, 255))
    im.save(os.path.join(outdir, f'{nome}.png'))
    return f'imagens/{nome}.png'
