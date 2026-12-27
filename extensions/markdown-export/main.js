codexPlus.extension((ctx) => {
  const downloads = new Map();
  let unregister;
  let generation = 0;
  function downloadMarkdownFallback(filename, markdown) {
    if (!filename || typeof markdown !== "string") {
      throw new Error("导出结果不完整");
    }
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    try { anchor.click(); }
    finally {
      anchor.remove();
      const timer = setTimeout(() => { downloads.delete(url); URL.revokeObjectURL(url); }, 1000);
      downloads.set(url, timer);
    }
  }

  async function saveMarkdown(filename, markdown, active) {
    if (!filename || typeof markdown !== "string") {
      throw new Error("导出结果不完整");
    }
    if (typeof window.showSaveFilePicker !== "function") {
      downloadMarkdownFallback(filename, markdown);
      return { status: "saved" };
    }
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{
          description: "Markdown",
          accept: { "text/markdown": [".md", ".markdown"] },
        }],
      });
      if (!active()) return;
      const writable = await handle.createWritable();
      let committed = false;
      try {
        if (!active()) return;
        await writable.write(markdown);
        if (!active()) return;
        await writable.close();
        committed = true;
        return { status: "saved" };
      } finally {
        if (!committed) {
          try { await writable.abort(); } catch {} // 写入失败时流可能已关闭。
        }
      }
    } catch (error) {
      if (error?.name === "AbortError") {
        return { status: "cancelled", message: "导出已取消" };
      }
      throw error;
    }
  }

  async function onActivate({ resolve }) {
    const started = generation;
    const active = () => !ctx.disposed && ctx.enhancementsEnabled !== false && generation === started;
    if (!active()) return;
    try {
      const ref = await resolve();
      if (!active()) return;
      if (!ref?.session_id) return ctx.toast("导出失败，未找到会话 ID", { type: "warn" });
      const result = await ctx.call("/export-markdown", ref);
      if (!active()) return;
      if (result.status !== "exported") return ctx.toast(result.message || "导出失败", { type: "warn" });
      const saved = await saveMarkdown(result.filename, result.markdown, active);
      if (active()) ctx.toast(saved.status === "cancelled" ? saved.message : result.message || "导出成功");
    } catch (error) {
      if (active()) ctx.toast(error?.message || "导出失败", { type: "warn" });
    }
  }

  const sync = () => {
    if (ctx.enhancementsEnabled === false) {
      generation++;
      unregister?.();
      unregister = null;
    } else if (!unregister) {
      unregister = ctx.registerRowAction({
        label: "导出", icon: "⇩", className: "codex-export-button",
        surfaces: ["sidebar", "archived"], order: 10, onActivate,
      }, { id: "markdown-export" });
    }
  };
  ctx.on("settings/loaded", sync);
  ctx.on("settings/changed", sync);
  ctx.effect(() => () => {
    generation++;
    for (const [url, timer] of downloads) {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    }
    downloads.clear();
  });
  sync();
});
