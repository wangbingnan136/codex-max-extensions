codexPlus.extension((ctx) => {
  const downloads = new Map();
  let unregister;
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

  async function saveMarkdown(filename, markdown) {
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
      const writable = await handle.createWritable();
      await writable.write(markdown);
      await writable.close();
      return { status: "saved" };
    } catch (error) {
      if (error?.name === "AbortError") {
        return { status: "cancelled", message: "导出已取消" };
      }
      throw error;
    }
  }

  async function onActivate({ resolve }) {
    try {
      const ref = await resolve();
      if (ctx.disposed) return;
      if (!ref?.session_id) return ctx.toast("导出失败，未找到会话 ID", { type: "warn" });
      const result = await ctx.call("/export-markdown", ref);
      if (ctx.disposed) return;
      if (result.status !== "exported") return ctx.toast(result.message || "导出失败", { type: "warn" });
      const saved = await saveMarkdown(result.filename, result.markdown);
      if (!ctx.disposed) ctx.toast(saved.status === "cancelled" ? saved.message : result.message || "导出成功");
    } catch (error) {
      if (!ctx.disposed) ctx.toast(error?.message || "导出失败", { type: "warn" });
    }
  }

  const sync = () => {
    if (ctx.enhancementsEnabled === false) {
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
    for (const [url, timer] of downloads) {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    }
    downloads.clear();
  });
  sync();
});
