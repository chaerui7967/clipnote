"""Clipnote 아이콘 만들기: 남색 둥근 사각형 + 흰 영상 화면 + 주황 캡처 브래킷 + 빨간 녹화 점 + 노트 줄.

    python scripts/make_icons.py            # public/icon/16|32|48|128.png
    python scripts/make_icons.py --preview  # 미리보기 PNG도 함께
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icon"
S = 16  # 16배로 크게 그린 뒤 줄여서 가장자리를 부드럽게


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def render(detail: bool) -> Image.Image:
    W = 128 * S
    s = lambda v: int(round(v * S))  # noqa: E731
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))

    # 배경: 남색 그라데이션 둥근 사각형 (128px는 바깥 투명 여백)
    grad = Image.new("RGBA", (W, W))
    gd = ImageDraw.Draw(grad)
    c1, c2 = (92, 124, 250), (54, 79, 199)
    for y in range(W):
        gd.line([(0, y), (W, y)], fill=lerp(c1, c2, y / W) + (255,))
    m = 8 if detail else 2
    mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(mask).rounded_rectangle([s(m), s(m), s(128 - m), s(128 - m)], radius=s(28 if detail else 30), fill=255)
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)

    # 영상 화면
    if detail:
        vx0, vy0, vx1, vy1 = 30, 32, 98, 74
    else:
        vx0, vy0, vx1, vy1 = 26, 34, 102, 86
    d.rounded_rectangle([s(vx0), s(vy0), s(vx1), s(vy1)], radius=s(7), fill=(255, 255, 255, 255))
    # 재생 삼각형
    cx, cy = (vx0 + vx1) / 2, (vy0 + vy1) / 2
    r = 10 if detail else 13
    d.polygon([(s(cx - r * 0.6), s(cy - r)), (s(cx - r * 0.6), s(cy + r)), (s(cx + r), s(cy))], fill=(76, 110, 245, 255))

    # 캡처 브래킷 (주황)
    amber = (255, 169, 77, 255)
    g = 7 if detail else 8
    fx0, fy0, fx1, fy1 = vx0 - g, vy0 - g, vx1 + g, vy1 + g
    L, T = (16, 5) if detail else (22, 9)
    for x, y, dx, dy in [(fx0, fy0, 1, 1), (fx1, fy0, -1, 1), (fx0, fy1, 1, -1), (fx1, fy1, -1, -1)]:
        xa, xb = sorted([x, x + dx * L])
        ya, yb = sorted([y, y + dy * L])
        d.rounded_rectangle([s(xa), s(y if dy > 0 else y - T), s(xb), s(y + T if dy > 0 else y)], radius=s(T / 2), fill=amber)
        d.rounded_rectangle([s(x if dx > 0 else x - T), s(ya), s(x + T if dx > 0 else x), s(yb)], radius=s(T / 2), fill=amber)

    # 노트 줄 (받아쓰기·요약)
    if detail:
        white = (255, 255, 255, 225)
        for y, x1 in [(90, 98), (100, 86), (110, 74)]:
            d.rounded_rectangle([s(30), s(y), s(x1), s(y + 5)], radius=s(2.5), fill=white)

    # 녹화 점 (빨강 + 흰 테두리)
    rx, ry, rr = (vx1 + 2, vy0 - 2, 11) if detail else (vx1 - 2, vy0 - 2, 15)
    d.ellipse([s(rx - rr - 3), s(ry - rr - 3), s(rx + rr + 3), s(ry + rr + 3)], fill=(255, 255, 255, 255))
    d.ellipse([s(rx - rr), s(ry - rr), s(rx + rr), s(ry + rr)], fill=(240, 62, 62, 255))
    return img


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    made = {}
    for size in (16, 32, 48, 128):
        im = render(detail=size >= 48).resize((size, size), Image.LANCZOS)
        im.save(OUT / f"{size}.png")
        made[size] = im
    if "--preview" in sys.argv:
        # 밝은/어두운 배경에 실제 크기와 4배 확대로 나란히
        pv = Image.new("RGBA", (16 + 32 + 48 + 128 + 128 * 2 + 60, 300), (255, 255, 255, 255))
        dark = Image.new("RGBA", (pv.width, 150), (32, 33, 36, 255))
        pv.paste(dark, (0, 150))
        x = 10
        for size in (16, 32, 48, 128):
            for yoff in (10, 160):
                pv.paste(made[size], (x, yoff), made[size])
            x += size + 10
        big = made[32].resize((128, 128), Image.NEAREST)
        pv.paste(big, (x, 10), big)
        big16 = made[16].resize((128, 128), Image.NEAREST)
        pv.paste(big16, (x + 138, 10), big16)
        (ROOT / "dist").mkdir(exist_ok=True)
        pv.save(ROOT / "dist" / "icon-preview.png")  # public에 두면 확장 패키지에 들어가므로 dist에
    print("아이콘:", ", ".join(str(OUT / f"{s}.png") for s in made))


if __name__ == "__main__":
    main()
