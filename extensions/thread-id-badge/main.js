codexPlus.extension((ctx) => {
  const pad = (n) => String(n).padStart(2, "0");
  let release;
  function render({ container, createdAtMs, projectLabel }) {
    const time = createdAtMs ? new Date(createdAtMs) : null;
    const stamp = time ? `${pad(time.getMonth()+1)}-${pad(time.getDate())} ${pad(time.getHours())}:${pad(time.getMinutes())}` : "";
    const label = [stamp, projectLabel].filter(Boolean).join("\n");
    if (!label) return;
    const node = document.createElement("span");
    node.textContent = label;
    node.title = [time?.toLocaleString(), projectLabel].filter(Boolean).join(" · ");
    node.setAttribute("aria-label", node.title);
    node.style.cssText = "display:block;max-width:min(22ch,25vw);overflow:hidden;text-overflow:ellipsis;white-space:pre;color:var(--text-secondary,inherit);opacity:.9;font:11px/1.1 ui-monospace,monospace;user-select:text";
    container.appendChild(node);
    return () => node.remove();
  }
  function sync() {
    if (ctx.enhancementsEnabled === false) {
      release?.();
      release = null;
    } else if (!release) {
      release = ctx.registerSlot({ slot: "sessionRow.prefix", render }, { id: "metadata" });
    }
  }
  ctx.on("settings/loaded", sync);
  ctx.on("settings/changed", sync);
  sync();
});
