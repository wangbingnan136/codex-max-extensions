codexPlus.extension((context) => {
  const style = document.createElement("style");
  style.id = "codex-max-task-board-style";
  style.textContent = codexMaxTaskBoardStyles + codexMaxTaskLinkStyles;
  document.head.appendChild(style);
  let cleanup = null;
  let pageRegistration = null;
  const dispose = () => { cleanup?.(); cleanup = null; };
  const sync = () => {
    if (context.enhancementsEnabled === false) {
      dispose(); pageRegistration?.(); pageRegistration = null;
    } else if (!pageRegistration) {
      pageRegistration = context.registerPage({
        title: "任务面板",
        icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 7v7M12 7v4M16 7v9"/></svg>',
        render({ container, close }) { dispose(); closePage = close; cleanup = codexMaxRenderTaskBoard(container, context); },
        onCleanup: dispose,
      }, { id: "task-board", navLabel: "任务面板" });
    }
  };
  context.on("settings/loaded", sync);
  context.on("settings/changed", sync);
  context.effect(() => {
    sync();
    return () => { dispose(); pageRegistration?.(); pageRegistration = null; style.remove(); };
  });
});
