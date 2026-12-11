import assert from "node:assert/strict";
import test, { before } from "node:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { Markdown } from "@earendil-works/pi-tui";
import { decorateCodeFenceLanguage, languageIcon, numberCodeLines, numberedNewFileResult, numberedReadResult, numberRenderedMarkdownCode } from "../lib/visual-polish/code-rendering.ts";
import { installMarkdownLineNumbers } from "../lib/visual-polish/transcript.ts";

const theme = {
  bold: (text: string) => text,
  fg: (_token: string, text: string) => text,
};

// Pi's syntax highlighter uses the global theme, not the renderer's theme stub.
before(() => initTheme(undefined, false));

test("logical code lines receive aligned line-number gutters", () => {
  assert.deepEqual(numberCodeLines(["alpha", "beta"], 9), [" 9 │ alpha", "10 │ beta"]);
  assert.deepEqual(numberRenderedMarkdownCode([
    "┌─ typescript",
    "  const a = 1;",
    "  const b = 2;",
    "└─",
    "",
  ], "const a = 1;\nconst b = 2;"), [
    "┌─ typescript",
    "  1 │ const a = 1;",
    "  2 │ const b = 2;",
    "└─",
    "",
  ]);
});

test("shared Markdown rendering numbers fenced code blocks", () => {
  const identity = (text: string) => text;
  const restore = installMarkdownLineNumbers();
  try {
    const markdown = new Markdown("```ts\nconst a = 1;\nconst b = 2;\n```", 0, 0, {
      heading: identity,
      link: identity,
      linkUrl: identity,
      code: identity,
      codeBlock: identity,
      codeBlockBorder: identity,
      quote: identity,
      quoteBorder: identity,
      hr: identity,
      listBullet: identity,
      bold: identity,
      italic: identity,
      strikethrough: identity,
      underline: identity,
    });
    const output = markdown.render(80).join("\n");
    assert.match(output, /``` ts/);
    assert.match(output, /1 │ const a = 1;/);
    assert.match(output, /2 │ const b = 2;/);
  } finally {
    restore();
  }
});

test("code fence labels use Nerd Font language icons without separate color styling", () => {
  assert.equal(languageIcon("python"), "");
  assert.equal(languageIcon("YAML"), "");
  assert.equal(languageIcon("unknown-language"), "");
  assert.deepEqual(
    decorateCodeFenceLanguage(["<border>```python</border>", "  pass", "```"], "python"),
    ["<border>``` python</border>", "  pass", "```"],
  );
  const unchanged = ["```", "text", "```"];
  assert.equal(decorateCodeFenceLanguage(unchanged, ""), unchanged);
});

test("expanded reads honor source offsets and leave notices outside the gutter", () => {
  const component = numberedReadResult({
    content: [{ type: "text", text: "const a = 1;\nconst b = 2;\n\n[8 more lines in file. Use offset=12 to continue.]" }],
  }, theme, {
    args: { path: "sample.ts", offset: 10 },
    isError: false,
  }, true);
  const output = component.render(100).join("\n");
  assert.match(output, /10 │/);
  assert.match(output, /11 │/);
  assert.match(output, /\[8 more lines in file/);
  assert.doesNotMatch(output, /12 │ \[8 more lines/);
});

test("new write and apply-patch files render numbered previews", () => {
  const write = numberedNewFileResult("write", {
    details: { _type: "new", content: "one\ntwo", filePath: "sample.ts" },
  }, theme).render(80).join("\n");
  const patch = numberedNewFileResult("apply_patch", {
    details: {
      _type: "applyPatchInfo",
      result: { applied: [{ action: "add", path: "sample.ts", newContent: "one\ntwo" }] },
    },
  }, theme).render(80).join("\n");
  assert.match(write, /1 │/);
  assert.match(write, /2 │/);
  assert.match(patch, /1 │/);
  assert.match(patch, /2 │/);
});

