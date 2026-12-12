import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


SKILL = Path(__file__).resolve().parents[1]
CHECK = SKILL / 'scripts' / 'check_svg.py'
OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
FIGURE = (OPEN + '<title>Hand meeting a rail</title><defs>'
          '<circle id="qa-hand" cx="15" cy="30"/><circle id="qa-rail" cx="15.5" cy="30"/>'
          '</defs><path d="M1 1h12v12Z" fill="#abc" stroke="#132D2A"/></svg>')


class SvgChecks(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.svg = self.directory / 'art.svg'
        self.svg.write_text(FIGURE, encoding='utf-8')

    def run_check(self, *args, status=0):
        result = subprocess.run([sys.executable, str(CHECK), '--json', str(self.svg), *map(str, args)],
                                text=True, capture_output=True, check=False)
        self.assertEqual(result.returncode, status, result.stdout + result.stderr)
        return result.stderr if status == 2 else json.loads(result.stdout)[0]

    def manifest(self, name, value):
        path = self.directory / name
        path.write_text(json.dumps(value), encoding='utf-8')
        return path

    def test_contact_and_palette(self):
        palette = self.manifest('palette.json', ['#aabbcc', '#132D2A'])
        contact = self.manifest('contacts.json', {'art.svg': [
            {'name': 'Hand meets rail', 'from': 'qa-hand', 'to': 'qa-rail', 'max': 1.0},
            {'name': 'Clearance', 'from': [10, 20], 'to': [10, 23], 'min': 2, 'max': 4},
        ]})
        report = self.run_check('--contacts', contact, '--palette', palette)
        self.assertEqual(report['paints'], {'#132d2a': 1, '#aabbcc': 1})
        self.assertEqual([c['distance'] for c in report['contacts']], [0.5, 3.0])
        self.assertTrue(all(c['passed'] for c in report['contacts']))

    def test_palette_and_contact_failures(self):
        palette = self.manifest('palette.json', ['#132d2a'])
        contact = self.manifest('contacts.json', {'art.svg': [
            {'name': 'Hand meets rail', 'from': 'qa-hand', 'to': 'qa-rail', 'max': 0.2},
        ]})
        report = self.run_check('--contacts', contact, '--palette', palette, status=1)
        self.assertTrue(any('approved palette: #aabbcc' in e for e in report['errors']))
        self.assertTrue(any('Hand meets rail: landmark distance' in e for e in report['errors']))

    def test_missing_landmark_is_configuration_error(self):
        contact = self.manifest('contacts.json', {'art.svg': [
            {'name': 'Missing', 'from': 'qa-missing', 'to': [0, 0], 'max': 1},
        ]})
        self.assertIn('unknown landmark', self.run_check('--contacts', contact, status=2))

    def test_external_links_duplicate_ids_and_bad_viewbox(self):
        self.svg.write_text(OPEN.replace('100 100', '-10 0') + '<g id="same"/><g id="same"/>'
                            '<use href="#missing"/><image href="https://example.test/a.png"/></svg>', encoding='utf-8')
        errors = ' '.join(self.run_check(status=1)['errors'])
        for message in ('positive width', 'duplicate ID', 'unresolved local reference', 'nonlocal href'):
            self.assertIn(message, errors)

    def test_dtd_rejected(self):
        self.svg.write_text('<!DOCTYPE svg>' + FIGURE, encoding='utf-8')
        self.assertIn('DTD', self.run_check(status=1)['errors'][0])

    def test_full_rectangle_is_only_a_warning(self):
        self.svg.write_text(FIGURE.replace('</svg>', '<rect width="100%" height="100" fill="#fff"/></svg>'),
                            encoding='utf-8')
        self.assertIn('backing rectangle', self.run_check('--transparent')['warnings'][0])


if __name__ == '__main__':
    unittest.main()
