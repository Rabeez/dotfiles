"""Inspect editable, self-contained SVG illustration assets without rendering them."""

import argparse
import json
import math
import re
import sys
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path


SVG = '{http://www.w3.org/2000/svg}'
HEX = re.compile(r'#[\da-fA-F]{3}(?:[\da-fA-F]{3})?\Z')
URL = re.compile(r'url\(\s*[\'\"]?([^()\s\'\"]+)[\'\"]?\s*\)', re.IGNORECASE)
PAINT = {'color', 'fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color'}
PASSIVE = {'svg', 'a', 'g', 'defs', 'symbol', 'switch', 'title', 'desc', 'metadata',
           'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
           'image', 'use', 'text', 'tspan', 'textPath', 'marker', 'pattern', 'clipPath',
           'mask', 'linearGradient', 'radialGradient', 'stop', 'filter', 'style'}
DRAW = {'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'use', 'image'}


def local(name):
    return name.rsplit('}', 1)[-1]


def hex_color(value):
    if not HEX.fullmatch(value):
        return None
    value = value.lower()[1:]
    return '#' + (''.join(c * 2 for c in value) if len(value) == 3 else value)


def numbers(value):
    values = [float(v) for v in re.split(r'[\s,]+', value.strip())]
    if not all(map(math.isfinite, values)):
        raise ValueError('nonfinite coordinate')
    return values


def full_rect(el, box):
    if el.get('transform') or el.get('fill') == 'none':
        return False
    x, y, width, height = box
    try:
        return [float(el.get('x', 0)), float(el.get('y', 0)),
                width if el.get('width') == '100%' else float(el.get('width', 0)),
                height if el.get('height') == '100%' else float(el.get('height', 0))] == [x, y, width, height]
    except ValueError:
        return False


def has_artwork(el):
    tag = local(el.tag)
    if tag in {'defs', 'title', 'desc', 'metadata', 'style'} or el.get('display') == 'none':
        return False
    return tag in DRAW or any(map(has_artwork, el))


def check(path, allowed=None, transparent=False, landmarks=None):
    report = {'file': str(path), 'errors': [], 'warnings': [], 'paints': {}, 'contacts': []}
    errors, warnings = report['errors'], report['warnings']
    try:
        text = path.read_text(encoding='utf-8-sig')
        # No DTDs or document-level stylesheet processing instructions in a portable asset.
        if re.search(r'<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet\b', text, re.IGNORECASE):
            raise ValueError('DTD, entity declaration, or XML stylesheet is not allowed')
        root = ET.fromstring(text)  # noqa: S314 (UTF-8 input; declarations rejected above)
    except (OSError, UnicodeError, ValueError, ET.ParseError) as exc:
        errors.append(str(exc))
        return report
    if root.tag != SVG + 'svg':
        errors.append('root must be <svg xmlns="http://www.w3.org/2000/svg">')
        return report
    try:
        box = numbers(root.get('viewBox', ''))
        if len(box) != 4 or min(box[2:]) <= 0:
            raise ValueError('invalid viewBox dimensions')
        report['viewBox'] = box
    except ValueError:
        box = None
        errors.append('viewBox must have four finite numbers and a positive width and height')

    ids, refs, colors, unknown = {}, set(), Counter(), set()
    # Markers under a top-level <defs> are non-rendering and share the root coordinate system.
    if landmarks is not None:
        for defs in root.findall(SVG + 'defs'):
            for marker in defs.findall(SVG + 'circle'):
                marker_id = marker.get('id', '')
                if not marker_id.startswith('qa-'):
                    continue
                try:
                    if marker.get('transform') or defs.get('transform'):
                        raise ValueError('transform on landmark')
                    coords = [float(marker.get(axis, '')) for axis in ('cx', 'cy')]
                    landmarks[marker_id] = point(coords, {})
                except ValueError:
                    errors.append(f'#{marker_id}: landmark circle needs numeric cx and cy, without transforms')
    for el in root.iter():
        tag = local(el.tag)
        if not el.tag.startswith(SVG) or (tag not in PASSIVE and not tag.startswith('fe')):
            errors.append(f'unsupported element: {tag}; use a static SVG asset')
        element_id = el.get('id')
        if element_id:
            if element_id in ids:
                errors.append(f'duplicate ID: {element_id}')
            ids[element_id] = el
        for attribute, value in el.attrib.items():
            key = local(attribute)
            if key.lower().startswith('on') or key == 'base':
                errors.append(f'unsupported attribute: {key}')
            if key in {'href', 'src'}:
                if value.startswith('#'):
                    refs.add(value[1:])
                elif not (tag == 'image' and re.fullmatch(r'data:image/(?:png|jpeg|webp|gif);base64,[\w+/=\s]+', value)):
                    errors.append(f'nonlocal {key} in <{tag}>; embed a supported raster or use a local fragment')
            if key not in {'href', 'src'}:
                for ref in URL.findall(value):
                    if ref.startswith('#'):
                        refs.add(ref[1:])
                    else:
                        errors.append(f'nonlocal url() in <{tag}>')
            if key in PAINT:
                color = hex_color(value.strip())
                if color:
                    colors[color] += 1
                elif value.lower() not in {'none', 'transparent', 'inherit'} and not URL.match(value):
                    unknown.add(value)
            if key in {'aria-labelledby', 'aria-describedby'}:
                refs.update(value.split())
            if key in {'style', 'class'}:
                unknown.add('CSS styling')
        if tag == 'style':
            warnings.append('stylesheet paint is not resolved; review the browser’s computed colors')
            if re.search(r'@import|url\(', el.text or '', re.IGNORECASE):
                errors.append('stylesheet imports and url() are not supported; use SVG attributes and local IDs')

    for ref in sorted(refs - ids.keys()):
        errors.append(f'unresolved local reference: #{ref}')
    name = root.get('aria-label', '').strip()
    if not name:
        name = ' '.join(''.join(ids[ref].itertext()).strip()
                        for ref in root.get('aria-labelledby', '').split() if ref in ids).strip()
    if not name and not any(''.join(t.itertext()).strip() for t in root.findall(SVG + 'title')):
        warnings.append('no SVG accessible name; add a title/ARIA name or document host alt text')
    if not has_artwork(root):
        errors.append('no drawing elements outside definitions or hidden groups')
    if transparent and box and any(full_rect(el, box) for el in root.findall(SVG + 'rect')):
        warnings.append('possible full-viewBox backing rectangle; verify it is intentional')
    if not colors:
        warnings.append('no explicit hexadecimal paints; inspect inherited/default colors')
    if unknown:
        warnings.append('unresolved or non-hex paint values: ' + ', '.join(sorted(unknown)))
    if allowed is not None and (extra := colors.keys() - allowed):
        errors.append('outside the approved palette: ' + ', '.join(sorted(extra)))
    report['paints'] = dict(sorted(colors.items()))
    return report


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8'))


def point(raw, landmarks):
    if isinstance(raw, str):
        if raw not in landmarks:
            raise ValueError(f'unknown landmark {raw!r}; use a qa-* circle directly inside top-level defs')
        return landmarks[raw]
    if (not isinstance(raw, list) or len(raw) != 2
            or not all(type(v) in (int, float) and math.isfinite(v) for v in raw)):
        raise ValueError('landmarks must be pairs of finite numbers')
    return raw


def check_contacts(report, checks, landmarks):
    if not isinstance(checks, list):
        raise TypeError('the contact checks for a file must be a list')
    for check_spec in checks:
        if not isinstance(check_spec, dict) or not isinstance(check_spec.get('name'), str) or not check_spec['name'].strip():
            raise ValueError('each check must have a nonempty name')
        name = check_spec['name']
        start, end = (point(check_spec.get(key), landmarks) for key in ('from', 'to'))
        lower, upper = check_spec.get('min', 0), check_spec.get('max')
        if (not all(type(v) in (int, float) and math.isfinite(v) and v >= 0 for v in (lower, upper))
                or lower > upper):
            raise ValueError(f'{name}: expected 0 <= min <= max (finite; max required)')
        distance = math.dist(start, end)
        ok = lower <= distance <= upper
        report['contacts'].append({'name': name, 'distance': round(distance, 4),
                                   'min': lower, 'max': upper, 'passed': ok})
        if not ok:
            report['errors'].append(f'{name}: landmark distance {distance:.3g} outside [{lower}, {upper}] SVG units')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('svg', nargs='+', type=Path, help='one or more SVG assets')
    parser.add_argument('--palette', type=Path, help='JSON array of approved #RGB or #RRGGBB colors')
    parser.add_argument('--contacts', type=Path, help='JSON map from SVG path (or basename) to landmark checks')
    parser.add_argument('--transparent', action='store_true', help='warn on direct full-viewBox rectangles')
    parser.add_argument('--json', action='store_true', help='emit a machine-readable report')
    args = parser.parse_args()
    try:
        allowed = None
        if args.palette:
            values = read_json(args.palette)
            if not isinstance(values, list) or not values or not all(isinstance(v, str) and hex_color(v) for v in values):
                raise ValueError('palette must be a nonempty JSON array of #RGB or #RRGGBB colors')
            allowed = {hex_color(v) for v in values}
        contacts = read_json(args.contacts) if args.contacts else {}
        if not isinstance(contacts, dict):
            raise TypeError('contact manifest must map paths or basenames to lists')
        reports, used = [], set()
        for path in args.svg:
            key = str(path) if str(path) in contacts else path.name
            landmarks = {}
            report = check(path, allowed, args.transparent, landmarks)
            reports.append(report)
            if key in contacts:
                if key in used:
                    raise ValueError(f'ambiguous contact manifest key: {key}; use paths')
                used.add(key)
                if 'viewBox' in report:
                    check_contacts(report, contacts[key], landmarks)
        if unused := contacts.keys() - used:
            raise ValueError('contact manifest keys did not match an input: ' + ', '.join(sorted(unused)))
    except (OSError, TypeError, ValueError, OverflowError) as exc:
        print(f'check_svg: {exc}', file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(reports, indent=2))
    else:
        for report in reports:
            print(f"{report['file']}: {len(report['errors'])} error(s), {len(report['warnings'])} warning(s)")
            if report['paints']:
                print('  Paints:', ', '.join(f'{paint} ({count})' for paint, count in report['paints'].items()))
            for contact in report['contacts']:
                print(f"  Contact: {contact['name']} = {contact['distance']:g} SVG units")
            for group, label in (('errors', 'error'), ('warnings', 'warning')):
                for message in report[group]:
                    print(f'  {label}: {message}')
    return int(any(report['errors'] for report in reports))


if __name__ == '__main__':
    sys.exit(main())
