codexPlus.extension((ctx) => {
  ctx.effect(() => () => document.getElementById("codex-max-usage-style")?.remove());
  codexMaxUsageDashboardExtension(ctx);
});
