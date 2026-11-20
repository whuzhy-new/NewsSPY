"""Extend the original NewsSPY family with a path-only AI wordmark.

Run manually with the original Montserrat Medium font:
  python3 webapp/scripts/create-ai-brand.py --font /path/to/Montserrat-Medium.otf
fontTools is only needed to regenerate this asset, never by the running app.
"""
import argparse
import copy
import csv
import io
import math
from pathlib import Path
import re
import sys
import tempfile
import xml.etree.ElementTree as ET

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.svgLib.path import parse_path
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from utils.file_lock import file_lock

NS = 'http://www.w3.org/2000/svg'
ET.register_namespace('', NS)


def create_brand(font_path):
    source = ET.fromstring((ROOT / 'webapp/public/brands/global.svg').read_text())
    paths = source.findall('.//{' + NS + '}path')
    font = TTFont(font_path)
    glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
    bounds = BoundsPen(glyphs)
    advance = 0
    for char in 'AI':
        name = cmap[ord(char)]
        glyphs[name].draw(TransformPen(bounds, (1, 0, 0, 1, advance, 0)))
        advance += font['hmtx'].metrics[name][0]
    left, bottom, right, top = bounds.bounds

    # Original family: 504px mark, 286px wordmark, 368px capsule and
    # approximately 173px capital letters. Keep the same 128px side padding.
    scale = 173 / (top - bottom)
    text_width = (right - left) * scale
    pill_left, pill_top, pill_height, padding = 2679, 991, 368, 128.22
    pill_width = math.ceil(text_width + padding * 2)
    text_left = pill_left + (pill_width - text_width) / 2
    baseline = pill_top + (pill_height - 173) / 2 + top * scale
    output = SVGPathPen(glyphs, ntos=lambda value: f'{value:.3f}'.rstrip('0').rstrip('.'))
    advance = 0
    for char in 'AI':
        name = cmap[ord(char)]
        glyphs[name].draw(TransformPen(output, (scale, 0, 0, -scale,
            text_left - left * scale + advance * scale, baseline)))
        advance += font['hmtx'].metrics[name][0]
    letters = output.getCommands()

    # Reuse the original capsule's corner curves. Only its horizontal straight
    # portions get shorter; corner radii and the existing emblem stay intact.
    recorded = RecordingPen()
    parse_path(paths[1].get('d'), recorded)
    contours = []
    for command, points in recorded.value:
        if command == 'moveTo':
            contours.append([])
        contours[-1].append((command, points))
    capsule = SVGPathPen(None, ntos=lambda value: f'{value:.3f}'.rstrip('0').rstrip('.'))
    delta = pill_width - 1041
    for command, points in contours[-1]:
        points = tuple((x + delta if x > (2679 + 3720) / 2 else x, y) for x, y in points)
        getattr(capsule, command)(*points)

    width = pill_left + pill_width - 114 + 1
    result = ET.Element('{' + NS + '}svg', {'viewBox': f'0 0 {width} 505',
        'width': str(width), 'height': '505'})
    ET.SubElement(result, '{' + NS + '}title').text = 'NewsSPY AI'
    group = ET.SubElement(result, '{' + NS + '}g', {'transform': 'translate(-114 -925)'})
    # All three original paths are preserved verbatim: NewsSPY + red N + shadow.
    for index in (0, 2, 3):
        group.append(copy.deepcopy(paths[index]))
    ET.SubElement(group, '{' + NS + '}path', {'d': capsule.getCommands() + letters,
        'fill': '#E54A42', 'fill-rule': 'evenodd'})
    font.close()
    return ET.tostring(result, encoding='unicode'), width


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--font', type=Path, required=True)
    args = parser.parse_args()
    svg, width = create_brand(args.font)
    destination = ROOT / 'webapp/public/brands/ai.svg'
    destination.write_text(svg, encoding='utf-8')

    # Keep the original resource catalog usable in the editor and Streamlit.
    catalog = ROOT / 'resources/svg_codes.csv'
    with file_lock(catalog):
        original = catalog.read_bytes()
        reader = csv.DictReader(io.StringIO(original.decode('utf-8-sig'), newline=''))
        rows, columns = list(reader), reader.fieldnames
        found = False
        for row in rows:
            if row['item'] == 'AI 动态':
                row['code'], found = svg, True
            elif row['item'] == '数读新闻':
                # Two pre-existing serialization typos prevent SVG parsing.
                row['code'] = re.sub(r'width=(\d+)"', r'width="\1"', row['code'], count=1)
                row['code'] = row['code'][:row['code'].rfind('</svg>') + 6]
        if not found:
            rows.append({'item': 'AI 动态', 'code': svg})
        backup = ROOT / 'webapp/.runtime/brand-design/svg_codes.before-ai.csv'
        backup.parent.mkdir(parents=True, exist_ok=True)
        if not backup.exists():
            backup.write_bytes(original)
        with tempfile.NamedTemporaryFile('w', encoding='utf-8-sig', newline='', dir=catalog.parent, delete=False) as handle:
            writer = csv.DictWriter(handle, fieldnames=columns)
            writer.writeheader()
            writer.writerows(rows)
            temporary = Path(handle.name)
        temporary.replace(catalog)
    # The same malformed 数读新闻 suffix also existed in the exported asset.
    analytics = ROOT / 'webapp/public/brands/analytics.svg'
    text = analytics.read_text()
    analytics.write_text(text[:text.rfind('</svg>') + 6])
    print(f'Created NewsSPY AI: {width} × 505, original paths + outlined Montserrat Medium AI')


if __name__ == '__main__':
    main()
