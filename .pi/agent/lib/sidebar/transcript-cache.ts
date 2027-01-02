// Pi's bundled classes aren't the SDK's constructors. Match the native update
// paths instead, and leave arbitrary (possibly animated) extension rows live.
function updateMethod(row: any): string | undefined {
  if (typeof row.setOutputPad !== "function") return;
  if (typeof row.updateContent === "function" && row.thinkingVisibilityOverrides instanceof Map) return "updateContent";
  if (typeof row.rebuild === "function" && Array.isArray(row.markdownTransformers)) return "rebuild";
  if (typeof row.updateDisplay === "function" && typeof row.updateResult === "function" &&
      typeof row.getRenderShell === "function") return "updateDisplay";
}

function cacheRow(row: any, update: string): () => void {
  let cached: { width: number; lines: string[] } | undefined;
  const restore: Array<() => void> = [];
  function wrap(name: string, replacement: Function) {
    const previous = Object.getOwnPropertyDescriptor(row, name);
    row[name] = replacement;
    restore.push(() => {
      if (row[name] !== replacement) return;
      if (previous) Object.defineProperty(row, name, previous);
      else delete row[name];
    });
  }
  for (const name of [update, "invalidate", "handleMouse"]) {
    const original = row[name];
    if (typeof original !== "function") continue;
    wrap(name, (...args: any[]) => {
      cached = undefined;
      return original.apply(row, args);
    });
  }
  const render = row.render;
  wrap("render", (width: number) => {
    // Streaming tools and assistant deltas must keep their own render cadence.
    if (row.isPartial || row.argsPending || row.isStreaming) return render.call(row, width);
    if (cached?.width === width) return cached.lines;
    const lines = render.call(row, width);
    cached = { width, lines };
    return lines;
  });
  return () => { for (const undo of restore) undo(); };
}

export function installTranscriptCache(root: any): (() => void) | undefined {
  const layout = root[Symbol.for("@earendil-works/pi-tui/layout-node")]?.();
  const scroll = layout?.entries?.[0]?.component;
  // Fullscreen document = header, loaded resources, chat. Keep Pi's native
  // container render and hit map; the cached lines are the same arrays it owns.
  const chat = scroll?.primary && scroll.child?.children?.[2];
  if (!Array.isArray(chat?.children) || typeof chat.render !== "function") return;
  const seen = new WeakMap<object, () => void>();
  const render = chat.render;
  const ownRender = Object.hasOwn(chat, "render");
  const renderChat = (width: number) => {
    for (const child of chat.children) {
      if (seen.has(child)) continue;
      const update = updateMethod(child);
      seen.set(child, update ? cacheRow(child, update) : () => {});
    }
    return render.call(chat, width);
  };
  chat.render = renderChat;
  return () => {
    if (chat.render === renderChat) {
      if (ownRender) chat.render = render;
      else delete chat.render;
    }
    for (const child of chat.children) seen.get(child)?.();
  };
}
