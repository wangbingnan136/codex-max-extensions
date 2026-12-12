  // 内存守护拓展的入口：拓展启用时每 5 秒问一次 /memory/stats，停用 / 热重载时摘掉胶囊和弹层。
  // 胶囊放进公开插槽 composer.below 给的容器，和用量状态栏同处一行；回收走 /memory/reclaim，
  // 深度回收、结束残留进程和打开服务器页都要先弹一次确认 / 提示。
  codexPlus.extension((ctx) => {
    codexPlusMemoryHost.call = (route, payload) => ctx.call(route, payload);
    codexPlusMemoryHost.ask = (question) => ctx.ask(question);
    codexPlusMemoryHost.toast = (text) => ctx.toast(text);
    codexPlusMemoryHost.config = () => ctx.config || {};

    ctx.registerSlot({
      slot: "composer.below",
      render: ({ container }) => {
        codexPlusMemoryState.slotHosts.add(container);
        syncCodexPlusMemoryGuard();
        return () => {
          codexPlusMemoryState.slotHosts.delete(container);
          if (codexPlusMemoryState.node?.parentElement === container) codexPlusMemoryState.node.remove();
          syncCodexPlusMemoryGuard();
        };
      },
    });
    ctx.effect(() => {
      startCodexPlusMemoryGuard();
      return () => stopCodexPlusMemoryGuard();
    });
  });
