# Graphviz notes

## Start with `dot`

Use `rankdir=TB` or `LR`, `rank=same` for peers, and `nodesep`/`ranksep` for breathing room. Use `constraint=false` for a return or annotation edge only when it shouldn't affect ordering. Avoid `splines=ortho` with edge labels or ports; try the default splines or `polyline` and inspect the result. Clip an edge to a cluster using `compound=true` and `lhead`/`ltail` only when it addresses the group as a whole; draw explicit fan-out if individual routes matter.

If the docs have no local style, start with the dotfiles setup diagram's light slate canvas and cool outlines:

```dot
graph [fontname="Helvetica", fontsize=12, fontcolor="#30334d", bgcolor="#eff1f5", pad=.22, nodesep=.35, ranksep=.45];
node [fontname="Helvetica", fontsize=13, fontcolor="#30334d", shape=box, style="rounded,filled", fillcolor="#ffffffd9", color="#7c7f93", margin=".15,.09"];
edge [fontname="Helvetica", fontsize=11, fontcolor="#414563", color="#626780", arrowsize=.68, penwidth=1.15];
```

For a group such as **App adapters**, use `style="rounded,dashed,filled"`, `color="#7c85a1"`, and `fillcolor="#dce7ff70"`. Graphviz accepts `#RRGGBBAA`; place translucent marks on a known background, or check the export against both light and dark hosts. Keep the boundary quieter than the boxes inside it.

## Use fixed positions sparingly

For a sequence or a necessary folded flow, `dot -Kneato -n2` preserves supplied node coordinates (`pos="x,y!"` in points); add positions for **all** nodes and route with ports where useful. Use aligned message endpoints for sequences, with short text above rather than on top of each message. For a folded flow, size columns for their widest **rendered** label, then leave room for both the arrow shaft and head. Shorten or wrap labels at meaningful breaks before shrinking text. If the arrows or type still crunch at embed width, split the diagram instead.

## Export

Use `dot -Tsvg source.dot -o diagram.svg` if the docs target displays SVG, or `dot -Tpng source.dot -o diagram.png` if PNG is needed. Preserve non-default layout flags with the source. Embed with Markdown image syntax and meaningful alt text.

Run the [QA script](../scripts/diagram_qa.py) with Python 3 (standard library only). This example assumes a global skill link in `~/.agents/skills/`; use the width available to the embedded image, not its original pixel width:

```sh
python3 "$HOME/.agents/skills/diagramming/scripts/diagram_qa.py" source.dot diagram.png --embed-width 720
```

For fixed positions, pass `--dot-arg=-Kneato --dot-arg=-n2`. The script checks the actual export against a fresh render, reports Graphviz warnings, and estimates text size and visible arrow-shaft length. Exit `0` means no warnings, `1` means review, and `2` means the check couldn't run. A differing export can be stale or built with different fonts, layout flags, or Graphviz. Geometry checks are heuristics: open the image at reading size, fix real issues, then re-render and recheck.
