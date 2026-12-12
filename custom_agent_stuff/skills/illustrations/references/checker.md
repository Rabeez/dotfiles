# Check a finished SVG

From the skill directory, replace the example path with the SVG to check. Pass more than one SVG to compare their paint inventories.

```sh
python3 scripts/check_svg.py /path/to/illustration.svg
```

Add `--transparent` when a full-bleed backing rectangle would be a defect. To check explicit paint values against an approved palette, add `--palette /path/to/palette.json`. Put the host colors **and** any approved material or skin colors in that JSON array, for example `["#F7F5EF", "#172D2A", "#006C62", "#CA896B"]`. Standardize to hex paints for reliable checks; stylesheet rules, named colors, inherited values, and raster imagery need browser review. Use `--json` for a machine-readable report. Exit codes: `0` no errors (warnings may remain), `1` asset checks failed, `2` usage or configuration error.

For intended contact or clearance, add `--contacts /path/to/contacts.json`. Key it by the SVG basename (or the exact input path if basenames collide). Use root-viewBox coordinates or reference non-rendering landmark circles you generate from the drawing geometry. For example, `<circle id="qa-sole" cx="120" cy="180"/>` goes directly inside a top-level `<defs>`; repeat for `qa-deck` at the intended support point. Set tolerances in SVG units appropriate to the drawing scale:

```json
{
  "illustration.svg": [
    {"name": "Sole meets deck", "from": "qa-sole", "to": "qa-deck", "max": 1.5},
    {"name": "Handle clears housing", "from": [245, 92], "to": [245, 98], "min": 4, "max": 8}
  ]
}
```

Regenerate landmark positions whenever geometry changes. This is a static consistency check for your own SVGs, not an SVG sanitizer, a CSS renderer, or a way to infer anatomy and contact. Finish with the [rendered review](craft.md#inspect-the-render); inspect hand and foot contact at magnification and compare the full set on the intended canvas.
