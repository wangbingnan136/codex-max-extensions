/// <reference path="../../types/codex-plus-extensions.d.ts" />
// registerCommand 只能新增命令。这里解除原生命令之间的替换关系，让 Codex 自己处理
// 目标编辑、计划模式退出、目标续跑和 Persistent 选模。无需拦截键盘或改写请求。
codexPlus.extension((ctx) => {
  const ROOT = "[data-codex-composer-root]";

  // 新对话未分配会话 ID，按容器隔离各个输入框。只检查当前提交的 React 分支。
  function registration(container) {
    const key = Object.keys(container).find((key) => key.startsWith("__reactFiber$"));
    const fiber = key && container[key];
    if (!fiber) return;
    let root = fiber;
    while (root.return) root = root.return;
    const current = root.alternate && root.stateNode?.current === root.alternate ? fiber.alternate : fiber;
    if (!current) return;
    const nodes = [current];
    for (let i = 0; i < nodes.length && i < 1200; i++) {
      const node = nodes[i];
      const props = node.memoizedProps;
      if (node !== current && props?.["data-codex-composer-root"] != null) continue;
      if (typeof props?.commands?.modes?.onOpenGoalEditor === "function") {
        if (props.goal?.isSideChat || props.commands.modes.composerMode === "cloud") continue;
        return persistentCommand(node);
      }
      for (let child = node.child; child; child = child.sibling) nodes.push(child);
    }
  }

  function persistentCommand(tree) {
    const nodes = [tree];
    for (let i = 0; i < nodes.length && i < 400; i++) {
      const node = nodes[i];
      const props = node.memoizedProps;
      if (node !== tree && props?.["data-codex-composer-root"] != null) continue;
      if (typeof props?.getModelOptions === "function" && typeof props.selectModel === "function") {
        // Codex 的注册 hook 保存了本次登记的命令副本和 [setter, id 列表, ...依赖]。
        // 同时验证两份 ref，任何一份结构变化都保留原行为。
        let command, update;
        for (let hook = node.memoizedState; hook; hook = hook.next) {
          const value = hook.memoizedState?.current;
          if (!Array.isArray(value)) continue;
          if (value.length === 1 && value[0]?.id === "persistent") command = value[0];
          if (typeof value[0] === "function" && value[1] === "persistent" && value[2] === "persistent") {
            update = value[0];
          }
        }
        if (command && update && command.enabled !== false &&
            (typeof command.onSelect === "function" || typeof command.submenu?.sections === "function")) {
          return { command, update };
        }
      }
      for (let child = node.child; child; child = child.sibling) nodes.push(child);
    }
  }

  function change(entry, from, to) {
    const { command, update } = entry;
    if (command.replacesCommand !== from || !Object.getOwnPropertyDescriptor(command, "replacesCommand")?.writable) return;
    // 卸载时原生 hook 按对象身份删除命令，必须保留同一个对象。换数组触发
    // 原生 Goal 重算自己的 onSelect、子菜单和描述，停用时同样处理。
    entry.pending = true;
    let changed = false;
    update((commands) => {
      entry.pending = false;
      if (entry.cancelled && from === "goal") return commands;
      if (!Array.isArray(commands) || !commands.includes(command)) return commands;
      if (command.replacesCommand === from) {
        command.replacesCommand = to;
        changed = true;
      }
      // React 可能用同一份输入重算，第二次仍须返回新数组。
      return changed && command.replacesCommand === to ? commands.slice() : commands;
    });
    return entry.pending || changed;
  }

  ctx.effect(() => {
    const active = new Map();
    function restore(editor, entry) {
      active.delete(editor);
      entry.cancelled = true;
      try { change(entry, undefined, "goal"); } catch { /* 输入框作用域已销毁 */ }
    }
    function scan() {
      const editors = new Set(document.querySelectorAll(ROOT));
      for (const [editor, entry] of active) if (!editors.has(editor)) restore(editor, entry);
      for (const editor of editors) {
        try {
          const entry = registration(editor);
          const old = active.get(editor);
          if (old && old.command !== entry?.command) restore(editor, old);
          if (old?.pending && old.command === entry?.command) continue;
          if (entry && change(entry, "goal", undefined)) active.set(editor, entry);
        } catch { /* 新版 Codex 不再提供相同的命令结构时，保留原生行为。 */ }
      }
    }
    ctx.onScan(scan, { phase: "deferred" });
    ctx.listen(document, "keydown", (event) => {
      if ((event.key === "/" || event.key === "@") && ctx.composer.editorFrom(event.target)) scan();
    }, true);
    scan();
    return () => { for (const [editor, entry] of active) restore(editor, entry); };
  });
});
