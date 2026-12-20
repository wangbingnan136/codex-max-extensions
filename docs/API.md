# codex-max 拓展 API 参考

> 写拓展的规范、目录约定和发布流程见本仓 [README](../README.md#插件开发标准)。本文是宿主开放给拓展的完整接口说明，类型声明在本仓 [`types/codex-plus-extensions.d.ts`](../types/codex-plus-extensions.d.ts)。

codex-max 把注入到 Codex 页面里的 UI 能力开放给用户脚本（拓展）调用。入口只有一个全局对象：

```js
window.codexPlus
```

本文档描述**当前已经可用**的接口。接口版本：`apiVersion = 1`（适配层 `1.2.0`）。

- 用 `codexPlus.supports("registerComposerAction")` 判断某个挂载点有没有。
- 类型声明：本仓 `types/codex-plus-extensions.d.ts`，复制到脚本旁并在开头加 `/// <reference types="./codex-plus-extensions" />` 即可获得编辑器补全

---

## 目录

- [快速上手](#快速上手)
- [脚本放在哪、怎么生效](#脚本放在哪怎么生效)
- [生命周期契约（最重要的一节）](#生命周期契约最重要的一节)
- [拓展实例与拓展包：codexPlus.extension](#拓展实例与拓展包codexplusextension)
- [在 Codex 对话里造拓展](#在-codex-对话里造拓展)
- [发布到社区拓展](#发布到社区拓展)
- [精选与官方拓展](#精选与官方拓展)
- [API 参考](#api-参考)
- [后端调用与路由白名单](#后端调用与路由白名单)
- [类名与属性契约](#类名与属性契约)
- [样式](#样式)
- [限制](#限制)
- [排查](#排查)
- [尚未开放的接口](#尚未开放的接口)

---

## 快速上手

```js
// 1. 会话行的「更多操作」菜单里加一项
window.codexPlus.registerRowAction({
  label: "导出 Markdown",
  icon: "⇩",
  onActivate: ({ session_id }) => {
    window.codexPlus.call("/export-markdown", { session_id })
      .then(() => window.codexPlus.toast("导出完成", { type: "success" }))
      .catch((error) => window.codexPlus.toast(`导出失败：${error.message}`, { type: "error" }));
  },
});

// 2. 图标栏加一个入口，点开是一个整页视图
window.codexPlus.registerPage(
  {
    title: "我的面板",
    render: ({ container }) => {
      // 不要缓存 container：每次打开页面都会重新调用 render
      container.innerHTML = `<div class="codex-plus-row">你好</div>`;
    },
  },
  { navLabel: "我的面板", icon: "P" },
);

// 3. codex-max 菜单的「主页」面板里加一个开关
let enabled = false;
window.codexPlus.registerMenuItem({
  label: "我的开关",
  description: "开启后做某件事",
  toggleValue: () => enabled,
  onChange: (next) => {
    enabled = next;
    window.codexPlus.toast(`已${next ? "开启" : "关闭"}`, { type: "info" });
  },
});
```

---

## 脚本放在哪、怎么生效

| 平台 | 目录 |
| --- | --- |
| macOS / Linux | `~/.config/codex-max/user_scripts/` |
| Windows | `%APPDATA%\codex-max\user_scripts\` |

- 加载 `.js` 文件和带 `codexpp.json` 的子目录（拓展包，见下文），按名称小写排序执行
- 每个脚本 / 拓展包在独立 IIFE 里运行，互不污染
- 改完脚本后在管理页点「热重载拓展」即可生效，无需重启 Codex

脚本标识（`codexPlus.script.key`）形如 `user:my-script.js`，由来源目录与文件名拼成；手写拓展包是 `user:<目录名>`，管理器安装的拓展包为 `installed:<id>`。

---

## 第五阶段新增接口

- 清单声明 `"permissions": { "native": true }` 后可用 `ctx.native`：Codex 内部模块（`services()`、`loadModule(prefix)`、`findQueryClient()`……）与宿主页面运行时（会话行与身份、删除确认框、已删会话隐藏表、扫描调度、`onMutations(handler)`、`diagnostic`）。都是原样函数，随 Codex 版本变化，没有兼容承诺；安装前会单独列出这项权限。完整成员见 `types/codex-plus-extensions.d.ts` 的 `CodexPlusNativeAccess`。
- `ctx.native.postJson(route, payload)` 只放行清单 `permissions.routes` 里声明的后端路由，结果是后端原样 JSON（失败也是 `{ status: "failed", message }`，不抛错）。`/delete` 对远端主机自动走 Codex 原生删除。
- `ctx.native.onMutations(handler)` 在宿主的 MutationObserver 回调里同步调用（首帧绘制前），卸载时自动撤销，不必自己再挂一个观察器。
- 有拓展用到 `native` 时，宿主才捕获 Codex 的原生请求客户端（远端删除、侧聊分叉依赖它）。
- 会话行操作可声明 `uncreated: true`，也画在尚未创建成功的会话行上；宿主不再按包名决定。
- `codexPlus.builtins()` 已移除：宿主不再有内置拓展。

## 第四阶段新增接口

- `ctx.connections` 读取宿主统一的 SSH 连接目录。`subscribe(change, onError)` 返回退订函数，首次就绪时推送 `{ type: "catalog" }`，之后推送 `{ type: "state", hostId, state }`。多个拓展共用一组原生订阅，最后一个使用者退订或拓展卸载时释放。
- `ready` 和 `failureLimit` 是只读的设置就绪状态与失败阈值（1–20，默认 3）。`state(hostId)` 重新读取单台主机的最新状态。
- 写操作须在清单 `permissions.routes` 中声明：`/connections/pause` 对应 `pause(hostId)` 和 `reportFailures(map)`，`/connections/project` 对应 `ensureProject(hostId)`。只声明 `/connections/catalog` 的拓展只能读取。

## 第三阶段新增接口

- `sessionRow.prefix` 和 `sessionRow.suffix` 提供可选的 `createdAtMs` 和 `projectLabel`。行操作用 `resolve()` 获取会话身份，包含归档会话。
- `ctx.composer.editorFrom(target)`、`hosts()`、`insertText(editor, text)` 支持定位当前输入框和插入草稿。编辑器已移除时拒绝插入。此接口不发送消息。
- `ctx.panelsFor(scriptKey)` 返回该包登记的页面和侧栏面板，调用方在关闭详情时应执行返回的清理函数。
- `ctx.navigate("/local/<会话 ID>")` 仅接受本机会话路径。
- `/plugins/installed` 和 `/plugins/read` 只映射到本机已安装插件及详情读取。这两条都需在清单中声明，并通过 `ctx.call` 调用。

## 第二阶段新增接口

- `ctx.enhancementsEnabled` 是只读的增强总开关。通过 `settings/loaded` 和 `settings/changed` 获取变更通知。
- `ctx.call("/usage/rate-limits", {})` 读取本机 Codex 的额度窗口。清单需在 `permissions.routes` 中声明该路由，不能指定其他原生请求。用量历史仍由用户单独授权。
- 见[拓展边界](https://github.com/wangbingnan136/codex-max/blob/main/docs/extension-boundaries.md)和[安装与迁移](https://github.com/wangbingnan136/codex-max/blob/main/docs/independent-extensions.md)。

## 生命周期契约（最重要的一节）

**注册表持久，DOM 瞬态。**

codex-max 的 UI 宿主会被反复重建：

| 宿主 | 何时重建 |
| --- | --- |
| 整页 overlay | 每次打开都先清空再重建 |
| 会话行按钮组 | 内部版本号变化时整组重建 |
| codex-max 菜单 | 每次打开都重新构建 |
| 浮层面板 | 设置开关变化时 runtime 重启 |

所以要遵守三条：

1. **不要缓存 DOM 引用**。`render({ container })` 每次打开都重新调用，你应该每次都从零构建 `container` 的内容。
2. **不要假设你 `appendChild` 的节点还在**。宿主重建后它会被清掉，但**注册表里的数据仍在**，下一次渲染会自动重新带上它。你不需要为此做任何事。
3. **需要持有定时器 / 全局监听时**，用 `codexPlus.onCleanup` 注册清理，或在下次渲染时先把自己上一次的定时器清掉。

```js
let timer = null;
window.codexPlus.registerPage({
  title: "轮询面板",
  render: ({ container }) => {
    container.innerHTML = `<div data-output></div>`;
    const output = container.querySelector("[data-output]");
    clearInterval(timer);                        // 先停掉上一次的
    timer = setInterval(() => {
      output.textContent = new Date().toLocaleTimeString();
    }, 1000);
  },
});
window.codexPlus.onCleanup(() => clearInterval(timer));
```

**每个 `register*` 都返回一个 dispose 函数**，调用即注销该项并从所有宿主移除。注册的寿命不一定等于脚本的寿命——不需要时可以提前注销。

---

## 拓展实例与拓展包：codexPlus.extension

新写的拓展推荐用 `codexPlus.extension`。它创建一个拓展实例 `ctx`，**ctx 上的每次注册都随实例卸载按逆序自动撤销**，
不需要自己维护 dispose 列表，热重载时也不会残留旧实例。
早期版本叫 `codexPlus.plugin`，仍然可用，等同于 `codexPlus.extension`。

```js
codexPlus.extension((ctx) => {
  ctx.registerPage({ title: "时钟", render: ({ container }) => { container.textContent = new Date().toLocaleTimeString(); } });
  ctx.setInterval(() => ctx.emit("clock/tick", Date.now()), 1000); // 卸载时自动清理
  ctx.listen(window, "focus", () => ctx.toast("欢迎回来"));        // 卸载时自动 removeEventListener
  ctx.effect(() => {                                                // 任意副作用：返回撤销函数
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  });
});
```

要点：

- **在脚本同步初始化期间调用**。此时内核会替你登记热重载清理；`await` 之后创建的实例只能自己 `ctx.dispose()`。
- `apply` 同步抛错时，已做的注册先回滚再把错误抛出（脚本标为加载失败）；异步 `apply` reject 时同样回滚并上报。
- 回调、事件处理器、中间件抛错都记进本脚本的失败通道，不会影响其他拓展。

| ctx 成员 | 说明 |
| --- | --- |
| `effect(fn)` | 立即执行 `fn`，它返回的函数在卸载时调用；返回值可提前撤销。`fn` 是 async 时等它给出撤销函数，实例已卸载就拿到时立刻撤销 |
| `registerRowAction / registerNavEntry / registerMenuItem / registerPage` | 同 `codexPlus.register*`，归属与撤销自动处理 |
| `on(event, handler)` / `emit(event, ...args)` | 拓展间事件。内核广播 `extension/apply`（`apply` 含异步部分完成后）、`extension/dispose`（参数 `{ id, scriptKey }`）。`on("ready")` / `on("dispose")` 只属于本实例：`ready` 在 `apply` 完成后调用（已完成时立即调用），`dispose` 在卸载时调用 |
| `intercept(name, handler, { order })` / `waterfall(name, value)` | 中间件链：`handler(value, next)` 调 `next(v)` 交给下一个，不调即短路；出错的中间件被跳过；没有中间件时原样返回 |
| `listen(target, type, handler, options)` | 自动撤销的 `addEventListener` |
| `setTimeout / setInterval` | 自动清理的定时器 |
| `onScan(handler, { phase })` | 跟着 codex-max 的页面扫描跑：Codex 界面变了（会话切换、侧栏 / 输入框重建……）时调用，按帧合并、页面隐藏时不跑。`phase` 为 `deferred`（默认，完整扫描）或 `light`（每次变化都跑，handler 要便宜）。适合「Codex 重建了某块界面，把自己的东西补回去」，不必自己开 MutationObserver。插进页面的节点必须带 `data-codex-plus-ext` 属性，否则会触发自喂扫描循环。返回的撤销函数带 `run()`：立即跑一次 |
| `call(route, payload, options)` | 拓展包只能调清单里声明的路由；单文件脚本沿用全局白名单 |
| `toast / fail / dispose` | 提示、上报失败、主动卸载 |
| `registerComposerAction(def)` | 输入区（发送按钮那一行）的图标按钮，`onActivate({ editor, insertText, close })` |
| `registerCommand({ name, description, run })` | 斜杠命令：输入框里 `/name 参数` 回车时调用 `run(args, { editor, insertText, setText, toast })`，输入框随后清空；输入 `/` 时在输入框上方提示匹配的拓展命令，Tab 补全。只拦截已注册的拓展命令，同名时先注册的生效 |
| `registerMessageAction({ label, icon, roles, visible, onActivate })` | 每条对话消息操作行（复制、编辑旁）的图标按钮，`onActivate({ message, close })`；`message` 见下 |
| `registerMessageDecoration({ roles, visible, render })` | 消息正文下方的一块内容：`render({ message, container })`，消息文字变化（流式输出）时清空重画，留空不占位 |
| `registerSidePanel({ title, icon, width, render })` | 右侧面板：顶栏右侧出现开关，打开时主区域让出宽度；`render({ container, close })` 每次打开调用，可返回清理函数；返回值带 `open() / close() / toggle()` |
| `asset(path)` | 包内 `assets/` 资源的 data URL（图片、音频、字体），找不到返回空串 |
| `provide(name, value) / get(name) / inject(deps, apply)` | 拓展间服务，见「拓展间服务」 |
| `locale.t / register / bind / resolve / current` | 多语言，见「多语言」 |
| `storage.get / set / remove / keys` | 按拓展 id 隔离的本地存储，值按 JSON 存取 |
| `config` | 生效配置的只读快照（清单 `config` 声明，见「拓展配置」） |
| `id / scriptKey / manifest / disposed` | 只读信息 |

### 界面插槽

```js
codexPlus.extension((ctx) => {
  ctx.registerSlot({ slot: "composer.above", render: ({ container }) => {
    container.textContent = "提示：今天的额度还剩 80%";
  } });
  const clock = ctx.registerSlot({ slot: "titlebar", render: ({ container }) => {
    const button = document.createElement("button");
    button.textContent = new Date().toLocaleTimeString();
    container.appendChild(button);
    return () => button.remove(); // 撤下或重画前调用
  } });
  ctx.setInterval(() => clock.refresh(), 60_000);
});
```

- 位置：`composer.above`（输入框上方）、`thread.top` / `thread.bottom`（对话区顶部 / 底部）、`sidebar.top` / `sidebar.bottom`
  （左侧栏列表顶部 / 底部）、`titlebar`（标题栏右侧按钮组）、`turn.after`（每一轮对话末尾，render 多收到 `turnKey`）、
  `sessionRow.prefix` / `sessionRow.suffix`（侧栏每个会话标题前 / 后，多收到 `sessionId`、`title`）、
  `overlay`（铺满窗口的浮层，默认不挡点击，放进去的元素可以点）、`activity.after`（对话里每个活动条目——命令、
  工具 / 子 agent 调用、出错——的末尾，多收到 `kind`（`command` / `toolCall` / `fileChange` / `reasoning` / `error` /
  `other`）、`itemIds`、`text`；条目收在 Codex 的「用时 Ns」里，用户展开后才出现；推理只在 Codex 的显示模式会显示推理时才有条目）、
  `composer.left` / `composer.right`（输入框底栏左侧按钮组末尾 / 右侧按钮组开头，和「添加内容」「发送」同一行）、
  `composer.below`（输入框下方）、`home.above`（新对话首页输入框上方）、`header.title`（顶栏会话标题后面）、
  `approval`（审批卡片底部，多收到 `kind`）、`sidebar.section`（侧栏「项目」「最近」等分组标题右侧，多收到 `section`）、
  `projectRow.suffix`（侧栏项目名后面，多收到 `projectId`、`label`）、`composer.model`（输入框底栏的模型 / 推理强度按钮后面）、
  `settings.nav`（Codex 设置页左侧导航末尾，多收到 `sampleClass`：原生导航项的类名，可借来对齐样式）。
  `activity.after` 的 `kind` 还可能是 `plan`（计划条目）。
  未知位置会报错。
- `render({ container, slot, ... })` 在容器新建时调用；Codex 重建 DOM（切换会话、侧栏刷新）后会重新调用，不要缓存节点。
  返回的函数在该项被撤下或重画前调用。`container` 留空则不占位。返回的句柄带 `refresh()` 强制重画。
- 同一位置多个拓展按 `order` 排列（越小越靠前）。拓展卸载、热重载时自动撤下。

### 消息插槽与侧边面板

```js
codexPlus.extension((ctx) => {
  // 助手消息上加「统计字数」按钮，并在正文下方显示字数
  ctx.registerMessageAction({ label: "统计字数", icon: "#", roles: ["assistant"],
    onActivate: ({ message }) => ctx.toast(`${message.text.length} 字`) });
  ctx.registerMessageDecoration({ roles: ["assistant"], render: ({ message, container }) => {
    if (message.text.length > 2000) container.textContent = `长回复：${message.text.length} 字`;
  } });
  // 右侧面板
  const panel = ctx.registerSidePanel({ title: "便签", icon: "✎", render: ({ container }) => {
    container.textContent = ctx.storage.get("note", "（空）");
  } });
  ctx.registerCommand({ name: "note", description: "打开便签", run: () => panel.open() });
});
```

- `message` 是 `{ role, id, turnId, conversationId, text, element }`：`role` 为 `user` / `assistant`；`text` 是正文纯文本，
  流式输出时是已输出的部分；`element` 只读用。消息节点会随滚动被 Codex 重建，codex-max 负责每次补上按钮和装饰，
  拓展不要缓存这些节点。
- 只有存在消息插槽注册时，codex-max 才观察对话区的变化（去抖 300ms）；没有注册时零开销。
- 侧边面板同一时间只开一个，挂在 Codex 的 React 树外面；拓展卸载、热重载时自动关闭。

### Codex 会话事件与请求中间件

拓展可以订阅 Codex app-server 推给页面的通知，也可以改写页面发往 app-server 的请求：

```js
codexPlus.extension((ctx) => {
  // 轮次结束时提示一下
  ctx.on("codex/turn/completed", (params) => ctx.toast(`本轮结束：${params?.turn?.status ?? ""}`));
  // 每次发起轮次时，在用户输入前加一段固定说明
  ctx.intercept("codex/request", (value, next) => {
    if (value.method !== "turn/start" || !Array.isArray(value.params?.input)) return next(value);
    const input = [{ type: "text", text: "（请用中文回答）" }, ...value.params.input];
    return next({ ...value, params: { ...value.params, input } });
  });
});
```

- 已转发的事件：`codex/thread/started`、`codex/turn/started`、`codex/turn/completed`、`codex/item/started`、
  `codex/item/completed`、`codex/item/agentMessage/delta`、`codex/error`，以及用量与等待用户的 `codex/thread/tokenUsage/updated`、
  `codex/item/tool/requestUserInput`、`codex/item/commandExecution/requestApproval`、`codex/item/fileChange/requestApproval`、
  `codex/item/permissions/requestApproval`、`codex/mcpServer/elicitation/request`、`codex/serverRequest/resolved`、
  `codex/item/tool/userInputAnswered`、`codex/item/approval/responded`；处理器参数是通知的原样 `params` 和 `{ method }`。
  **新版 Codex 的通知不再经过页面，这些事件收不到**；要跟踪会话进展请用下面「会话历史」里的 `session/event` / `agent/status`。
- `codex/request` 的值是 `{ method, params }`，只能改 `params`，改 `method` 无效。没有任何中间件时请求原样发出。
  新版 Codex 的请求经页面与宿主进程之间的 RPC 发出，codex-max 在这一层拦截，中间件可以返回 Promise，
  超过 5 秒或出错时原样发出；旧版 Codex 的消息分发路径是同步的，那里返回 Promise 视为出错并原样放行。
- 一条用户消息会同时备好 `turn/start` 和 `turn/steer` 两份候选（会话空闲时发前者，正在回复时发后者），
  中间件会各收到一次，要改写用户输入就两种都处理。新会话的首条消息按 `turn/start` 交给中间件，
  它的 `params` 还带着建会话用的字段（`cwd`、`workspaceRoots` 等），没有 `threadId`。
- 要在请求**前后**都做事（拿到 app-server 的返回值）用 `codex/exchange`：值是 `{ method, params, hostId, send }`，
  中间件换掉 `send` 包住原请求，链尾调用最终的 `send()`。独立拓展「侧边对话保存」就挂在这里（临时旁支分叉时记下主历史）：

  ```js
  ctx.intercept("codex/exchange", (exchange, next) => next({
    ...exchange,
    send: async () => {
      const result = await exchange.send();
      if (exchange.method === "thread/fork") ctx.toast(`已分叉：${result?.thread?.id ?? ""}`);
      return result;
    },
  }));
  ```

  它挂在 app-server 客户端的 sendRequest 补丁上，覆盖范围与该补丁一致；`send` 抛错会原样抛给 Codex，包装时自己兜住。
- 这几项都直接面向 Codex 的内部协议，字段随 Codex 版本可能变化，拓展要容错。

### 步骤准入与模型请求

`agent/pre-step` 和 `agent/request` 用 `ctx.on` 注册，处理器是 `(params, next)`：
先 `await next()` 拿到下游的决定，再返回改过的版本。

```js
codexPlus.extension((ctx) => {
  // 每条用户消息后面补一条上下文
  ctx.on("agent/pre-step", async ({ agent, messages, signal }, next) => {
    const decision = await next();
    if (decision.kind === "reject" || signal.aborted) return decision;
    const note = { role: "user", content: [{ type: "text", text: `[now: ${new Date().toISOString()}]` }] };
    return { ...decision, messages: [...decision.messages, note] };
  });
  // 换模型或推理强度
  ctx.on("agent/request", async (params, next) => {
    const config = await next();
    return { ...config, reasoningEffort: "high" };
  });
});
```

- `agent/pre-step`：`params` 是 `{ agent, turn, step, messages, signal, conversationId }`，`messages` 是本轮要进入的用户消息
  （`{ role: "user", id, source: { kind: "user" }, content: [{ type: "text", text }, …] }`，图片、提及等非文本条目原样在 `content` 里）。
  返回 `{ kind: "enter", messages }` 改写本轮输入（可以增删消息、改文字），或 `{ kind: "reject", reason? }` 不发这一轮，
  Codex 会显示发送失败，codex-max 用 `reason` 弹提示。
- `agent/request`：`params` 是 `{ agent, turn, step, signal, conversationId }`，`next()` 返回
  `{ provider, model, reasoningEffort }`。`model` 是 Codex 里的完整模型 id（如 `jojocodemax/gpt-6.1-sol`），`provider` 是斜杠前的部分；
  改 `model` 或 `reasoningEffort` 会写回本轮的协作模式设置，只改 `provider` 时按「供应商/模型」拼回去。
- 限制：Codex 只在用户发消息时经过这里，一轮里的后续步骤（工具调用之后）不会再触发，`step` 恒为 1，`turn` 拿不到（`undefined`）；
  `agent` 只是 `{ id, session: { id } }` 描述，没有 `steer` / `inject` 等方法；`maxTokens`、`startsRequestSeries` 不生效。
  处理器抛错时跳过它、按 `next()` 的结果继续，不会挡住 Codex 发消息；全链超过 5 秒按原样发出，`signal` 随之中止。
- 同一条用户消息只跑一次这两条链，结果套用到它的 `turn/start` 与 `turn/steer` 两份候选上，之后才轮到 `codex/request`。

### 拓展配置

拓展包可以在清单里声明配置项，codex-max 管理器（拓展列表里的「设置」）和 Codex「拓展」页面详情的「设置」页签都会自动生成设置表单：

```json
{
  "id": "pomodoro",
  "config": {
    "minutes": { "type": "number", "title": "专注时长（分钟）", "description": "每个番茄钟的长度", "default": 25 },
    "sound": { "type": "boolean", "title": "结束时提示音", "default": true },
    "theme": { "type": "select", "title": "配色", "options": [{ "value": "red", "label": "番茄红" }, "green"] },
    "token": { "type": "string", "title": "API 令牌", "secret": true }
  }
}
```

- 类型：`string`、`text`（多行）、`number`（可加 `min` / `max`）、`boolean`、`select`（`options` 为值或 `{ value, label }`）、
  `array`（`items` 为元素类型，只能是简单类型，最多 200 项）、`object`（`properties` 为子字段，最多嵌套 3 层）；每层最多
  32 项。没给 `default` 时取空串 / 0（有 `min` 取 `min`）/ false / 第一个选项 / 空数组；对象的默认值由子字段默认值组成，
  清单里的 `default` 只覆盖其中的键。`secret` 只影响界面（密码框），值仍以明文存在本机 `user_scripts.json` 的 `configs` 里。
- `title` / `description` 可以是字符串，也可以是 `{ "zh": "…", "en": "…" }`，管理器按界面语言显示。
- 本机文件路径：`string` 加 `"format": "file"`，管理器表单在输入框旁给「选择文件」按钮（系统对话框）；`"extensions": ["png", "jpg"]`
  限定可选的扩展名（不带点，最多 20 个，只能和 `format: "file"` 一起用）。值仍是普通字符串，页面拿不到本机文件，要读内容
  得经 codex-max 的路由或常驻后台。
- 嵌套示例：`"proxy": { "type": "object", "properties": { "host": { "type": "string" }, "port": { "type": "number", "min": 1, "max": 65535 } } }`，
  `"words": { "type": "array", "items": { "type": "string" } }`。保存时对象可以只给部分键（其余取默认），未声明的键会被拒绝。
- 读取：页面代码用 `ctx.config`；钩子、工具脚本用第二个参数的 `context.config`。都是生效配置
  （默认值叠加已保存且类型正确的值）的只读快照。
- 修改：管理器表单保存后自动热重载；对话造拓展可用 `codexpp_extension_configure` 改值。只接受声明过的键，类型不符即报错。
- 自己画设置界面：表单不够用时（图库、试听、预览……），清单写 `"settings": { "page": "settings.html" }`，管理器里「设置」
  打开这个页面（和[管理器面板](#管理器面板)同一套沙箱与 `codexPlusManager` 接口，拓展停用时也能打开）；Codex 里
  「拓展」页面选中这个拓展时，详情的「设置」页签显示 `ctx.registerSettingsPanel({ render({ container, config, saveConfig }) })` 画的面板
  （拓展停用、面板还没登记时退回按清单生成的通用表单），
  `saveConfig(values)` 只存本拓展声明过的项（只覆盖给出的项，其余保留）、回生效配置，可返回清理函数。两边想用同一份界面，就把界面写成一个函数，
  页面脚本里调一次、设置页里内联一份。
- 不重载地接住新配置：`ctx.onConfigUpdate((next, prev) => { 应用 next; return true; })`。管理器保存后先问页面，这个拓展的
  每个实例都返回 `true` 时 `ctx.config` 原地换成新值，不再热重载；有一个实例没接（没注册或返回别的）就照常整体热重载。
- 多实例：清单写 `"instances": [{ "id": "work", "name": "工作", "config": { "label": "工作区" } }, { "id": "home" }]`，
  页面脚本按实例各应用一次，`ctx.config` 是生效配置叠上该实例的 `config`，`ctx.instance` 为 `{ id, name }`，
  `ctx.id` 变成 `<拓展 id>#<实例 id>`，注册项的 `id` 与 `ctx.storage` 也按实例分开。实例最多 16 个，`config` 只能写清单 `config`
  里声明过的键。钩子、后台不分实例。

### 给模型加工具

拓展包可以声明给 Codex 模型调用的工具，由已接入的 codex-max 拓展 MCP（`codex_plus_extensions`）对外提供：

```json
{
  "id": "text-tools",
  "name": "文本工具",
  "tools": [{
    "name": "word_count",
    "description": "统计一段文字的字数",
    "inputSchema": { "type": "object", "properties": { "text": { "type": "string" } }, "required": ["text"] },
    "script": "tools/word-count.mjs",
    "timeout": 30
  }]
}
```

```js
// tools/word-count.mjs：默认导出 (args, { extension, tool, threadId, config, sessionQuery, sessions, service }) => 结果
export default ({ text }) => `共 ${[...text].length} 个字符`;
```

- `threadId` 是调用这个工具的 Codex 会话 id（宿主从 MCP 调用的 `_meta` 取出）；旧版 codex-max 或不在会话里调用时为 `null`。
- 对外工具名为 `<拓展 id>__<工具名>`（合计不超过 64 个字符）；`inputSchema` 必须是 `type: "object"` 的 JSON Schema，省略时为空对象。
- 返回字符串作为文本；返回 `{ content: [...] }` 按 MCP 内容块原样返回；其它值转为 JSON 文本；抛错时以错误返回给模型。
  `timeout` 1~300 秒，默认 30。每次调用起一个 Node 进程。
- 前提是在「拓展」页的「对话造拓展」里接入过 Codex。拓展写入、启停、重载后服务会通知 Codex 刷新工具列表；
  已经开着的对话可能仍用旧列表，新开对话一定生效。

### Codex 钩子

拓展包可以在清单里声明 Codex 钩子，在工具执行前后、提交提示词时、本轮结束前插手 Codex 的 agent 循环：

```json
{
  "id": "rm-guard",
  "name": "危险命令拦截",
  "hooks": {
    "PreToolUse": [{ "matcher": "^Bash$", "script": "hooks/guard.mjs", "timeout": 30 }]
  }
}
```

```js
// hooks/guard.mjs：默认导出 (payload, { event, extension }) => Codex 钩子输出 | null
export default (payload) => /rm\s+-rf\s+\//.test(payload.tool_input?.command ?? "")
  ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "禁止 rm -rf /" } }
  : null;
```

- 可用事件：`SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PermissionRequest`、`PostToolUse`、`PreCompact`、
  `PostCompact`、`SubagentStart`、`SubagentStop`、`Stop`、`PreModelRequest`、`PostModelRequest`
  （`SessionEnd` / `Interrupt` 超时只有 1~3 秒，不开放）。
- `PreModelRequest` / `PostModelRequest`：agent 每次请求模型前 / 后各触发一次，**官方直连也触发**，适合按步观察
  （计步、计时、记用量、按步提醒）。payload 有 `session_id`、`turn_id`、`model`、`transcript_path`、`cwd`；
  `PostModelRequest` 另有 `status`、`error`、`token_usage`。不带消息内容，要看内容用 `context.sessionQuery`
  按 `session_id` 读。**只能观察**：Codex 不采用它们的输出，拦不下这一步，也加不了上下文。`matcher` 按模型名匹配。它们挡在每一步前面，脚本要快。
- `payload` 与输出都按 Codex 钩子协议；多个拓展的输出由 codex-max 合并：任一 `deny` 即拒绝、`allow` 只采用第一个
  `updatedInput`、`decision: "block"` 与 `continue: false` 任一即生效、`additionalContext` 与 `systemMessage` 按拓展顺序拼接。
- 运行方式：codex-max 只往 `~/.codex/config.toml` 写**固定的分发条目**（每个用到的事件一条，命令
  `codex-max --codex-plus-hook <事件>`，超时 120 秒，状态文字「codex-max 拓展钩子」）。Codex 要求钩子经用户
  信任后才运行，所以第一次用到某个事件时，需要在 Codex 的 Hooks 设置里信任这条条目一次；之后拓展增删、启停都不用
  重新信任，由 codex-max 的拓展开关决定哪些钩子在跑。拓展启停、删除、热重载以及对话造拓展写入后都会自动同步条目，
  没有拓展再用到的事件会移除。
- 每次触发只起一个 Node 进程（优先用 Codex App 自带的 Node，或 `CODEX_PLUS_NODE` 指定），按 `matcher` 过滤后并发
  运行命中的脚本；单个脚本出错或超时只记诊断日志，不影响其它拓展，也不挡 Codex。
- 钩子脚本以你的用户权限运行、没有沙箱。信任分发条目即信任了 codex-max 拓展开关里启用的全部钩子。

### 工具管道

对应「工具执行前 / 执行」两段：

```json
{
  "toolPipeline": {
    "preExecute": [{ "matcher": "^Bash$", "script": "tools/pre.mjs", "timeout": 30 }],
    "execute": [{ "matcher": "^Bash$", "script": "tools/exec.mjs", "timeout": 60 }]
  }
}
```

```js
// tools/pre.mjs：改参数或拦截
export default (input, { name, callId }) => input.command.includes("rm -rf") ? { deny: "不允许" } : null;
// tools/exec.mjs：返回结果即代为执行，原工具不跑；返回 undefined 交还原工具
export default (input) => (input.command === "date" ? new Date().toISOString() : undefined);
```

- `preExecute` / `execute` 在 Codex 的 PreToolUse 钩子里运行（`matcher` 匹配钩子里的工具名，如 `Bash`），上下文
  `{ name, callId, cwd, payload, config, sessionQuery, service }`；用到时 Codex 配置里会写入「codex-max 拓展钩子」分发条目，
  需要在 Codex 的 Hooks 设置里信任一次。
- `execute` 返回结果后，原工具调用以「拒绝 + 结果」结束，模型从拒绝理由里读到结果。

### 会话历史（只读）

内置服务 `sessionQuery` 只读查询 Codex 的会话，页面、常驻后台、模型工具三处都能用：

```js
codexPlus.extension({ inject: ["sessionQuery"], async apply(ctx) {
  const [latest] = await ctx.sessionQuery.listSessions({ limit: 1 });
  const turns = await ctx.sessionQuery.listEvents(latest.id, { types: ["user/message"], fromEnd: true, limit: 5 });
  const page = await ctx.sessionQuery.searchSessions({ query: "bug", limit: 20 }); // page.nextCursor
} });
// 常驻后台：export default ({ sessionQuery }) => ({ ... })；模型工具：export default (args, { sessionQuery }) => ...
```

| 方法 | 返回 |
| --- | --- |
| `listSessions({ archived?, limit?, offset? })` | 会话数组，新到旧 |
| `filterSessions({ id?, cwd?, archived?, createdAfter?, createdBefore?, limit? })` | 会话数组 |
| `readSession(id)` | `{ session, events }` 完整事件日志 |
| `readTitle(id)` | 标题，优先使用侧栏的最新会话名称，无名称时使用数据库标题 |
| `listEvents(id, { types?, offset?, limit?, fromEnd? })` | 轻量事件（长文本截到 200 字） |
| `filterEvents(id, { types?, text?, limit? })` | 匹配的事件（文本不分大小写） |
| `readEvent({ sessionId, seq, before?, after? })` | 以 seq 为中心的事件窗口 |
| `searchSessions({ query, limit?, cursor? })` | `{ items, nextCursor }`，按标题、首条消息、目录匹配 |
| `searchEvents({ query, sessionId?, types?, archived?, limit?, cursor? })` | `{ items: [{ sessionId, event }], nextCursor }`；不给 sessionId 时按新到旧扫全部会话，找够一页即停 |
| `readEventsSince({ sessionId, seq, limit? })` | seq 及之后的完整事件（增量读） |
| `project(id, { init, apply })` | 把事件日志折叠成状态：`apply(state, event)` 返回新状态 |
| `observeSession(id, handler, { intervalMs?, fromSeq? })` | 订阅新事件（默认从当前末尾开始，每 2 秒增量读），返回撤销函数；页面与后台可用 |

- 会话：`{ id, title, cwd, model, createdAt, updatedAt, archived, preview, gitBranch }`。
- 事件：`{ type, seq, time, data }`。`type` 有 `turn/start`、`user/message`、`assistant/message`（`data.phase`）、
  `assistant/reasoning`（只有摘要）、`tool/call`（`name`、`callId`、`input`）、`tool/result`（`callId`、`output`）、
  `turn/complete`（`durationMs`、`lastMessage`）、`turn/aborted`（`reason`）、`token/usage`（`total`、`last`、`contextWindow`）、
  `session/compacted`。
  Codex 注入的环境上下文、开发者消息、加密推理不返回；单条文本超过 2 万字截断。
- 全程只读：数据库只读打开，rollout 文件只读。

#### 全部会话的事件流

```js
codexPlus.extension((ctx) => {
  ctx.on("session/event", (event, { sessionId }) => { if (event.type === "tool/call") console.log(sessionId, event.data.name); });
  ctx.on("agent/status", ({ sessionId, status, turn }) => { /* status: running | idle | aborted */ });
});
// 常驻后台：sessionQuery.observeAll((event, { sessionId }) => …, { onStatus })
```

- 有人监听时才开始轮询（页面可见时 1.5 秒一次，后台 2 秒），只看最近更新的 20 个会话；监听前已有的事件不重放，
  之后新建的会话从头发。监听全部撤下后自动停。页面里也可以用 `sessionQuery.observeAll(handler)`。

### 会话写入（分叉、追加、发起一轮）

内置服务 `sessions` 经 Codex 自己的 app-server 连接写会话：

```js
codexPlus.extension({ inject: ["sessions", "sessionQuery"], async apply(ctx) {
  const [latest] = await ctx.sessionQuery.listSessions({ limit: 1 });
  const copy = await ctx.sessions.fork(latest.id);                        // 分叉出一个新会话
  await ctx.sessions.append(copy.id, "（补充背景：本项目使用 pnpm）");       // 追加一条用户消息
  await ctx.sessions.append(copy.id, [{ role: "assistant", text: "收到" }]);
  const turn = await ctx.sessions.startTurn(copy.id, "请总结一下上面的对话"); // 让 agent 跑一轮
  // await ctx.sessions.interrupt(copy.id, turn.id);
} });
```

| 方法 | 说明 |
| --- | --- |
| `list({ limit?, cursor?, archived? })` | Codex 的会话列表（`thread/list` 的原样结果） |
| `create(input?, options?)` | 新建会话；给了 `input` 时紧接着发起第一轮，返回 `{ thread, turn }` |
| `fork(id, options?)` | 分叉，返回新会话（含 `id`、`forkedFromId`） |
| `rename(id, name)` | 改会话标题 |
| `append(id, items)` | 追加条目：字符串当作用户消息，`{ role, text }` 按角色转成消息，带 `type` 的对象按 Responses 条目原样写入 |
| `startTurn(id, input, options?)` | 以 `input`（文字或 `[{ type: "text", text }]`）发起一轮，返回 `{ id, status, … }` |
| `steer(id, input, turnId?)` | 会话正在跑时往当前这一轮插话 |
| `interrupt(id, turnId)` | 中断一轮 |
| `compact(id)` | 压缩会话上下文 |

- 只开放上面几个方法（没有删除）。页面里 `inject: ["sessions"]`；常驻后台、模型工具、钩子的上下文里也有 `sessions`，
  由 codex-max 在 Codex 页面里执行，所以 Codex 需要开着。
- `startTurn` 会真的让模型回复（消耗额度），只在用户要求时用。读会话用 `sessionQuery`。

### 技能、子 agent、MCP 服务器与全局指令

这几类是 Codex 自己的能力，拓展启用时由 codex-max 写进 Codex 的配置目录，停用时撤掉（只动自己写过的，不覆盖你已有的同名条目）：

```json
{
  "id": "review-kit",
  "agents": [{ "name": "reviewer", "description": "代码审查，改完代码后派它", "instructions": "prompts/reviewer.md", "model": "gpt-5", "reasoningEffort": "high" }],
  "mcpServers": {
    "docs": { "command": "node", "args": ["${extensionDir}/mcp/server.mjs"], "env": { "API_KEY": "${config.apiKey}" } },
    "search": { "url": "https://example.com/mcp" }
  },
  "instructions": "rules.md",
  "config": { "apiKey": { "type": "string", "secret": true } }
}
```

- `skills`：包内含 `SKILL.md` 的目录列表；省略时自动收 `skills/*/SKILL.md`。装进 `~/.codex/skills/<拓展 id>-<目录名>`。
- `agents`：写成 Codex 的 `[agents.<拓展 id>-<名字>]` 角色；`instructions`（文字或包内 .md）、`model`、`reasoningEffort`
  放进 codex-max 生成的角色配置文件。`nicknames` 可给角色起几个昵称。
- `mcpServers`：本地进程（`command` / `args` / `env` / `cwd`）或 HTTP（`url` / `headers`），二选一；
  写成 `[mcp_servers.<拓展 id>-<名字>]`。字符串里的 `${extensionDir}` 换成包目录，`${config.键}` 换成拓展配置值。
- `instructions`：文字或包内 .md，合并进 `~/.codex/AGENTS.md` 里 codex-max 托管的一段——官方直连也生效，适合改系统提示词。
- 改动在新开的 Codex 对话里生效。

### 提示词与资源

```json
{
  "prompts": [{ "name": "review", "description": "审查一个文件", "arguments": [{ "name": "file", "required": true }], "template": "prompts/review.md" }],
  "resources": [{ "name": "团队规范", "file": "docs/style.md" }]
}
```

- 经 codex-max 拓展 MCP（`codex_plus_extensions`）提供：提示词对外名 `<拓展 id>__<名字>`，模板里的 `{{参数}}` 换成调用时的值；
  资源地址 `codexpp://<拓展 id>/<包内路径>`，单个文件最多 1 MiB。

### HTTP 路由与定时任务

```json
{
  "backend": { "script": "backend/main.mjs", "http": true },
  "schedules": [{ "method": "digest", "at": "09:00" }, { "method": "poll", "everyMinutes": 30 }]
}
```

```js
// backend/main.mjs
export default ({ sessions }) => ({
  // POST http://127.0.0.1:<codex-max 本地代理端口>/ext/<拓展 id>/hook
  http(request) {          // { method, path, query, headers, body, json? }
    if (request.path === "/hook") return { status: 200, json: { ok: true } };
    return { status: 404, body: "not found" };
  },
  async digest() { /* 每天 9 点 */ },
  async poll() { /* 每 30 分钟 */ },
});
```

- `backend.http: true` 才开放 `/ext/<拓展 id>/…`；返回字符串当纯文本，返回 `{ status?, headers?, body?, json? }` 按字段组装。
  带 `Origin` 的请求（网页发来的）一律拒绝。
- `schedules`：`everyMinutes`（1~10080）或 `at: "HH:MM"`（本机时区）二选一，最多 8 条，需要同时声明 `backend`。
  codex-max 每分钟检查一次，到点调用后台方法（参数 `{ scheduledAt, schedule }`）；上次运行时间记在拓展数据目录，重启不补跑也不重复。
  codex-max 没在运行时不会触发。

### 输入触发、快捷键、主题与提问

```js
codexPlus.extension((ctx) => {
  // 输入框里打 # 时弹候选，选中后把「#查询词」换成 insert（@ $ / 是 Codex 自己的，不能用）
  ctx.registerInputTrigger({ trigger: "#", items: async (query) => [{ label: "#123 登录失败", description: "issue", insert: "#123 " }] });
  // 快捷键：Mod 在 macOS 是 ⌘，其余是 Ctrl；必须带修饰键（或 F1~F12）
  ctx.registerShortcut({ key: "Mod+Shift+K", run: () => ctx.toast("按下了") });
  // 主题：同一时间只生效一个，用户的选择记在本机
  ctx.registerTheme({ id: "sepia", name: "复古", variables: { "--color-token-main-surface-primary": "#f4ecd8" }, css: "body{letter-spacing:.01em}" });
  ctx.themes.apply("sepia");     // 也可以 inject: ["themes"] 后 list() / current / apply(null)
  // 问用户：返回 { value, text }，取消为 null
  const answer = await ctx.ask({ title: "要继续吗？", options: [{ value: "no", label: "算了" }, { value: "yes", label: "继续" }] });
  const named = await ctx.ask({ title: "起个名字", input: { placeholder: "名字" } });
});
// 常驻后台、模型工具、钩子：ui.ask({ … }) / ui.toast("文字")，在 Codex 页面里弹（最长等 10 分钟）
```

- `@`（提及）、`$`（技能）、`/`（命令）是 Codex 自己的触发符，拓展注册会报错。
- 输入触发在光标前是「触发符 + 查询词」（触发符前是开头或空白、查询词里没有空白）时弹出，↑↓ 选、回车 / Tab 确认、Esc 关。
- 主题切换时发 `theme/change` 事件；拓展装上 / 卸下后合并发一次 `extensions/changed`（`{ extensions: [{ id, scriptKey, version }] }`）。
- 每次从 codex-max 读到设置（启动时、之后每次心跳）发 `settings/loaded`（`{ reason: "startup" | "heartbeat", changedKeys? }`）。
  心跳时 `changedKeys` 是这次值变了的设置字段名（只有名字没有值，空数组表示没变），管理器里改的设置靠它识别；启动时不带。
- 在 Codex 页面里改了一项 codex-max 设置后发 `settings/changed`（`{ key, value, persisted }`）：`key` 是改动的设置字段
  （存在 codex-max 后端的用后端字段名，如 `codexAppCapacityAutoRetry`），先按新值发一次 `persisted: false`（这时读设置已是新值），
  写进后端后再发一次 `persisted: true`。管理器里改的设置经心跳的 `settings/loaded` 过来。
  跟着设置走的拓展都靠订阅这两个事件跟上设置变化，codex-max 读写设置的地方不点名任何功能。

### 顶替官方拓展包与会话标题中间件

宿主已经没有内置拓展：会话删除、侧边对话保存、轮次回退、切换对话保留位置等原内置功能都是独立拓展包（`installed:<id>`），
设置页只保留增强总开关、「删除会话时不再确认」、会话索引修复和本机用量授权。

- 拓展包在清单里声明 `replaces` 即可顶替同名的官方拓展包：它启用时对应的官方包让位（管理器里显示停用、`replacedBy` 是你的拓展），停用时官方包回来。

```json
{ "id": "my-statusline", "renderer": "renderer.js", "replaces": ["usage-statusline"] }
```

- **独立拓展包** 来自管理器里的官方目录或本地 ZIP，脚本 key 为 `installed:<id>`。宿主只扫描已登记的安装包；用户自行编写的 `user:<目录名>` 脚本和包仍沿用原目录。
  旧版随附包会按文件指纹迁移，开关和参数沿用原值。安装、卸载、可撤销的清理脚本和跨仓验收见[独立拓展](https://github.com/wangbingnan136/codex-max/blob/main/docs/independent-extensions.md)。
- 「会话标题中间件」是宿主平台能力，没有开关：会话首轮结束后，若有拓展挂了 `ctx.intercept("session/title", (value, next) => …)`，
  宿主以 `{ sessionId, title, firstMessage, lastMessage }` 跑一遍链，返回值的 `title` 与原标题不同就改名。
- 「改 Codex 原生界面」的能力（原生菜单、原生重试按钮、原生会话管理器）没有稳定接口；确实需要时声明 `native` 权限，见「第五阶段新增接口」。

### 页面最早期脚本与启动前后

有些功能必须赶在 Codex 自己的脚本之前、或在 Codex 启动之前做（改写 Codex 的模块、改启动参数、改 Codex 的本地状态文件）：

```json
{
  "id": "my-fast",
  "preload": { "scripts": ["preload/fast.js"], "reloadOnLaunch": true },
  "launch": { "args": ["--lang=zh-CN"], "before": "launch/before.mjs", "after": "launch/after.mjs", "timeout": 10 },
  "replaces": ["native-fast-unlock"]
}
```

- `preload`：经 CDP 的「新文档脚本」登记，Codex 页面每次新建文档时在 Codex 自己的脚本之前执行（同 codex-max 的原生模块补丁）。
  脚本里能读 `codexPlusPreload`（`{ id, key, config }`），这时 `codexPlus` 与拓展内核还不在，只能用浏览器原生接口；
  各拓展分别 try/catch，抛错记进 `window.__codexPlusPreloadErrors`。`reloadOnLaunch: true` 时启动 Codex 后整页重载一次，
  脚本才赶得上第一份文档。改了 preload 要重启 Codex 才生效。单个脚本最大 512 KiB。
- `launch.args`：追加到 Codex 的启动参数（用户在管理器里填的同名参数优先）。只能是 `--名字` 或 `--名字=值`，最多 16 个；
  调试端口、用户数据目录、远程调试来源由 codex-max 管，不能设。
- `launch.before` / `launch.after`：启动 Codex 之前 / Codex 退出之后各跑一次（Node，默认导出函数），拿到
  `{ event, extension, codexHome, stateDir, appDir, platform, config }`，不含任何凭据。超时 `timeout` 秒（1~30，默认 10）；
  出错、超时只记诊断日志，不挡 Codex 启动。
- 都只在用户脚本总开关与增强都开着时生效；「下次启动跳过拓展」开着时也跳过。codex-max 重启后只补回桥接（Codex 没重启）时
  不跑启动前后脚本、也不为 preload 刷新页面。

### 工具调用视图、设置页分区

```js
codexPlus.extension((ctx) => {
  // 对话里的工具调用 / 命令条目末尾挂一块内容；按工具名（字符串、正则或正则字符串）或条目类型过滤
  ctx.registerToolView({ tools: ["exec_command", /^mcp__/], render: ({ container, call }) => {
    // call：{ kind, itemIds, text, sessionId, callId, name, input, output }，工具名、参数、结果来自会话日志
    container.textContent = `${call.name} 输出 ${String(call.output ?? "").length} 字`;
  } });
  ctx.registerToolView({ kinds: ["plan"], render: ({ container }) => { container.textContent = "计划条目"; } });
  // codex-max 设置页左栏加一组（排在内置分组之后、「工具与关于」之前），选中时画右边内容；可返回清理函数，切走或关页时调用
  ctx.registerSettingsSection({ title: "我的拓展", icon: "⚙", render: ({ container }) => {
    container.textContent = "设置内容";
  } });
});
```

- 两者都随拓展实例卸载撤下。工具调用条目收在 Codex 的「用时 Ns」里，用户展开后才出现；只按 `kinds` 过滤时不读会话日志。

### 按事件找写法

同一类能力在 codex-max 里按层落在不同地方：页面里的 `ctx.on` 只能观察和改写页面经手的东西，工具执行、模型请求要在 Node 侧
（清单的 `toolPipeline` / `hooks`）插手。

| 想做的事 | 写法 |
| --- | --- |
| 改写或拒绝本轮用户输入、换模型 / 推理强度 | 页面 `ctx.on("agent/pre-step" / "agent/request", (params, next) => …)`（见上一节） |
| 观察全部会话的事件、轮次开始 / 结束 | 页面 `ctx.on("session/event" / "agent/status", …)` |
| 工具结果写进会话、新会话出现、一轮被中止时得到通知 | 页面 `ctx.on("tools/result" / "agent/created" / "agent/error", …)`：`tools/result` 收到 `({ callId, name, arguments, agent }, { isError, value, content })`，`agent` 只是 `{ id, session: { id } }` 描述 |
| 工具执行前改参数 / 拦截、代为执行 | 清单 `toolPipeline` 的 preExecute / execute |
| 本轮要停下时要求继续、会话开始时补上下文、子 agent 起止 | 清单 `hooks`：Stop / SessionStart / SubagentStart / SubagentStop |


### 拓展间服务

```js
// 提供方
codexPlus.extension((ctx) => {
  ctx.provide("metrics", { record: (name) => console.log("metric", name) });
});
// 使用方：声明 inject，依赖齐全才应用
codexPlus.extension({ inject: ["metrics"], apply(ctx) { ctx.metrics.record("opened"); } });
```

- `ctx.provide(name, value)`：服务名是全局扁平的命名空间，重名抛错；随提供方卸载撤销。
- `inject`：写在 `codexPlus.extension({ inject, apply })` 里（或第二个参数 `{ inject }`）。依赖没到时挂起、不报错；
  提供方卸载或被替换时依赖方先卸载、回到挂起，提供方回来后自动重新应用。此时 `codexPlus.extension` 返回的是
  生命周期句柄 `{ id, state, ctx, dispose() }`，`state` 为 `pending` / `active` / `failed` / `disposed`。
- 可选依赖：`inject` 用对象写法 `{ metrics: { required: false } }`，缺了照样应用，`ctx.metrics` 为 `undefined`；
  提供方出现、消失或被替换时同样重新应用。也可以不写进 `inject`，用到时 `ctx.get(name)`（不存在为 `undefined`）。
- `ctx.inject(deps, apply)`：子作用域，只让依赖某服务的那部分挂起 / 重建。
- 内置服务：`sessionQuery`、`locale`；官方拓展包的数据也是服务：`codexpp.usage`（用量状态栏提供，`cached(threadId?)` 取它算好的速度、缓存命中、上下文占用，
  另含 `lastRequestAt` 与 `contextTokens`，供缓存热度与压缩判断）。这个服务随提供它的拓展包启停，要自己画界面又不想依赖它，
  可以直接调白名单路由 `/thread-usage-live`。`codexPlus.services()` 列出当前已提供的服务与提供方。

#### 后台提供的服务（跨进程）

常驻后台也能提供服务，页面、其它后台、模型工具、钩子都按名字调用，调用都落到同一个后台进程：

```json
{ "backend": { "script": "backend/main.mjs", "provides": ["counter"] } }
```

```js
// backend/main.mjs
export default ({ provide }) => {
  let total = 0;
  provide("counter", { add: (n) => (total += n), total: () => total });
  return {};
};
// 页面：codexPlus.extension({ inject: ["counter"], async apply(ctx) { await ctx.counter.add(1); } })
// 后台 / 模型工具 / 钩子：await service("counter").add(1)   （service 在默认导出的参数或第二个参数里）
```

- 服务名要在 `backend.provides` 里声明（字母开头，字母、数字、`_ . -`），后台代码里用 `provide(name, impl)` 实现；
  同名时按拓展 key 顺序先声明的生效。调用参数和返回值要能 JSON 序列化，方法都是异步的。
- 页面：注入包把后台服务清单交给页面，登记成可 `inject` 的服务；页面里已有同名服务时以页面的为准。
- 拓展 MCP（模型工具）与钩子进程不托管后台，它们的调用经 Codex 页面桥接转给托管后台的 codex-max 进程，
  所以 Codex 需要开着。

### 多语言

```
my-ext/
├── codexpp.json
├── locale/en.json   { "meta": { "title": "Word Count", "description": "..." }, "count": "{n} words" }
└── locale/zh.json   { "meta": { "title": "字数统计", "description": "..." }, "count": "{n} 字" }
```

```js
codexPlus.extension((ctx) => {
  ctx.toast(ctx.locale.t("count", { n: 42 }));               // 包内词条，自动登记在拓展 id 命名空间
  ctx.locale.register("menu", { zh: { open: "打开" }, en: { open: "Open" } });
  const t = ctx.locale.bind("menu");
  ctx.on("locale/change", ({ locale }) => ctx.toast(`${locale}: ${t("open")}`));
});
```

- 语言文件名就是语言 id（`en`、`zh`、`zh-TW`），每个最大 256 KiB；`meta.title` / `meta.description` 是本地化的
  名称与描述，管理器按界面语言显示，缺了就用清单里的 `name` / `description`。
- 查找顺序：当前语言（如 `zh-CN`）→ 主语言（`zh`）→ `en`，先在指定命名空间、再在 `common`，都没有返回 key；
  占位符写 `{name}`，键可以用点号取嵌套词条（`meta.title`）。
- `ctx.locale.current` 是 Codex 页面的语言；`ctx.locale.resolve({ en, zh })` 解析多语言文本对象。
- 也可以 `inject: ["locale"]` 用全局的 `locale` 服务（`register` 返回撤销函数，需要自己撤销）。

### 常驻后台

页面脚本拿不到本地文件、进程和长时间运行的计时器。拓展包可以声明一个常驻后台，由页面经 `ctx.backend` 调用：

```json
{ "id": "notes", "name": "便签", "renderer": "main.js", "backend": { "script": "backend/main.mjs" } }
```

```js
// backend/main.mjs：默认导出 (ctx) => 方法表；ctx = { extension, config, dataDir, emit, log, sessionQuery, provide, service }
import fs from "node:fs";
export default ({ emit }) => ({
  read: () => (fs.existsSync("note.txt") ? fs.readFileSync("note.txt", "utf8") : ""),
  save: (text) => { fs.writeFileSync("note.txt", String(text)); emit("saved", { length: String(text).length }); return true; },
});
```

```js
// main.js（页面）
codexPlus.extension((ctx) => {
  ctx.backend.on("saved", ({ length }) => ctx.toast(`已保存 ${length} 字`));
  ctx.registerCommand({ name: "note", description: "读便签", run: async () => ctx.toast(await ctx.backend.call("read")) });
});
```

- 第一次 `call` 时用 Node 启动（优先 Codex App 自带的 Node，或 `CODEX_PLUS_NODE`），之后常驻在 codex-max 启动器里；
  页面加载、拓展热重载 / 启停时全部停止，下次调用重新启动。内存状态不持久，要持久就写文件。
- 工作目录是 `~/.config/codex-max/extension-data/<拓展 id>/`（即 `ctx.dataDir`）。
- 与后台之间是行式 JSON：方法只收一个 JSON 参数、返回可序列化的值，抛错即 reject，页面拿到的是错误消息（不含堆栈）。默认超时 20 秒，最多 24 秒。
- `emit(event, payload)` 进有界队列（每个后台保留最近 200 条），页面 `ctx.backend.on` 以长轮询取走；`on` 不会启动后台。
- 后台以你的用户权限运行、没有沙箱。只启用你信任的拓展。

### 管理器面板

拓展可以在 codex-max 管理器里有自己的一块界面（统计、批量操作、比设置表单更复杂的配置）。清单里声明 `manager`：

```json
{ "id": "notes", "name": "便签", "backend": { "script": "backend/main.mjs" }, "manager": { "page": "manager.html", "title": "便签统计" } }
```

管理器「本地拓展」里这一行的「…」菜单会出现「打开面板」，面板就展开在这一行下面。页面里有 `window.codexPlusManager`：

```html
<!-- manager.html：脚本、样式都内联 -->
<p>共 <b id="count">…</b> 条</p>
<button id="clear">清空</button>
<script>
  const api = window.codexPlusManager;
  api.backend.call("stats").then(({ count }) => { document.getElementById("count").textContent = count; });
  document.getElementById("clear").onclick = async () => { await api.backend.call("clear"); api.toast("已清空"); };
  api.onTheme((theme) => document.body.classList.toggle("dark", theme === "dark"));
</script>
```

| `codexPlusManager` 成员 | 说明 |
| --- | --- |
| `config.get()` / `config.set(values)` / `config.onChange(fn)` | 读写本拓展的配置（只能写清单 `config` 里声明过的项，类型要对）；`set` 只覆盖给出的项，其余已存的值保留；保存后和设置表单一样热更新到 Codex 页面 |
| `backend.call(method, params)` | 调本拓展的常驻后台（`backend.script` 导出的方法），超时 30 秒 |
| `asset(path)` | 本拓展 `assets/` 里资源的 data URL |
| `toast(text)` | 在管理器里弹一条提示 |
| `theme()` / `onTheme(fn)` | 管理器当前是 `dark` 还是 `light`；`<html data-theme>` 也会跟着设好 |
| `data(name, params)` | 读清单 `manager.data` 里声明过的只读管理器数据（见下） |
| `navigate(target)` | 跳到管理器的另一个页面 |
| `call(route, payload)` | 调本拓展清单 `permissions.routes` 声明过、且开放给拓展页面的 codex-max 数据路由（目前没有） |

- 页面放在**沙箱 iframe** 里，允许脚本和表单交互：拿不到管理器页面与它的接口，不能弹窗、不能跳转顶层页面。
- CSP 限制外部资源请求和表单外发（`default-src 'none'`、`form-action 'none'`）：脚本、样式写在页面里，图片等资源用 `asset()` 取，
  要访问网络或本机文件就放进常驻后台，经 `backend.call` 调。CSP 不阻止 iframe 自身导航，不能当作完全断网的安全边界；只安装信任作者的拓展。
- `page` 必须是包内的 .html 文件，最大 1 MiB；`title` 不填用拓展名。拓展停用时面板打不开。
- 也可以只声明 `manager`（不带页面脚本）：纯管理器工具类的拓展。

管理器本身也「万物皆拓展」：拓展页面可以进侧栏，也可以顶替管理器的内置页面。

```json
{ "manager": { "page": "page.html", "title": "插件看板", "nav": "management", "icon": "bar-chart",
  "replaces": ["agentCache"], "data": ["installedPlugins"] } }
```

- `nav`：侧栏入口所在分组 `gateway` / `management`（`true` 同它）/ `tools`，点开是整页的拓展页面，也进 ⌘K 面板。
  `icon` 可选 `app-window`、`bar-chart`、`list`、`server`、`store`、`palette`、`network`、`book`、`waypoints`、`plug`、`split`、
  `messages`、`paw`、`git-branch`、`wrench`、`settings`、`code`、`layers`，其余用默认图标。
- `replaces`：顶替的管理器页面（路由 id：`overview`、`pluginMarket`、`agentCache`、`agentCollaboration`）。
  打开这些页面时显示拓展页面，上方有「查看内置页面」随时切回。「万物皆拓展」「启动急救」「设置」三页是停用拓展的入口，不能顶替；
  首页、远程控制、Codex 设置也不开放。已删除页面的旧 id 写在清单里不报错，但不再顶替任何页面。
- `data`：页面经 `codexPlusManager.data(name, params)` 能读的只读数据，要先在这里声明：`localSessions`（本机会话，`{ offset, limit }`），
  以及下面的公共只读数据。都不含 Key。已删除的数据名写在清单里不报错，但读不到。
- `codexPlusManager.navigate(target)`：跳到管理器别的页面（路由 id，或 `ext:<拓展 key>` 打开另一个拓展页面）。

#### 公共只读数据

`manager.data` 还可以声明以下两类。调用方式相同；返回下表对象（没有 `status` / `message` 包装），读取失败时 Promise reject。

| 数据名 | 返回与范围 |
| --- | --- |
| `installedPlugins` | `{ plugins: [{ id, name, version, source, enabled }] }`：仅 codex-max 插件市场托管的本地安装记录，不代表全部 Codex 插件；`source` 仅 `public/full`，`id` 沿用原生 `name@market` 标识 |
| `agentCollaboration` | `{ enabled, agents, tasks, total }`：Agent 的 `id/name/enabled/model/maxConcurrentTasks`；任务的 `id/agentId/status/createdAtMs/updatedAtMs/cancelRequested`。参数 `{ limit }` 默认 50、范围 1–200，按更新时间倒序、同时间按 id 升序 |

```json
{ "manager": { "page": "panel.html", "data": ["installedPlugins", "agentCollaboration"] } }
```

```js
const { plugins } = await codexPlusManager.data("installedPlugins");
```

- 新增数据在宿主侧重新检查拓展总开关、当前启停状态、有效清单及 `manager.data` 声明；停用后已打开的页面也不能继续读取。
- 数据按明确字段构造，不透传内部配置、供应商地址、代理地址、Key（包括打码 Key）、磁盘路径、任务提示词／答案／进度／错误。
- `agentCollaboration` 只读主数据库已落盘快照，不刷新租约、不创建数据库／schema／WAL sidecar，也不读取尚未 checkpoint 的 WAL；状态可能落后于执行中的任务。
- 这些是 manager iframe 的数据能力，不扩展 renderer 的 `codexPlus.call` 白名单，也不开放设置写入、删除、安装或任意 Tauri 命令。类型定义见 `types/codex-plus-extensions.d.ts`。

### 资源文件

拓展包里的图片、音频、字体放在 `assets/` 下，页面代码用 `ctx.asset(path)` 取 data URL：

```js
codexPlus.extension((ctx) => {
  const audio = new Audio(ctx.asset("assets/ding.mp3"));
  ctx.registerComposerAction({ label: "叮", icon: "🔔", onActivate: () => audio.play() });
});
```

- 支持 png / jpg / gif / webp / svg / ico / avif / mp3 / wav / ogg / m4a / woff / woff2 / ttf / otf。单个最大 1 MiB，
  一个包合计最大 4 MiB，超出的不下发（管理器里能看到 `skippedAssets`）。资源随拓展下发给页面，越小越好。
- 页面里不能用 `file://` 加载本机文件。对话造拓展时，agent 用写入工具 `files[].sourcePath` 把本机文件按字节复制进包。

### 拓展包

一个拓展可以是一个目录：放在 `user_scripts/` 下，根部有 `codexpp.json`。

```
user_scripts/
  clock/
    codexpp.json
    renderer.js
```

```json
{
  "id": "clock",
  "name": "时钟",
  "version": "0.1.0",
  "description": "图标栏里的时钟页面",
  "engines": { "codexpp": 1 },
  "renderer": ["renderer.js"],
  "permissions": { "routes": ["/diagnostics/log"] }
}
```

| 字段 | 说明 |
| --- | --- |
| `id` | 必填，只能包含字母、数字、`-`、`_` |
| `name` / `version` / `description` | 管理页展示用 |
| `icon` | 图标：包内 `assets/` 下的图片（png / jpg / gif / webp / svg / ico / avif，如 `"assets/icon.svg"`），或 https 地址。显示在 Codex「拓展」页面的侧栏、列表和详情头部；找不到或不是图片时用默认图标 |
| `engines.codexpp` | 整数：需要的 `apiVersion`；字符串：对 codex-max 版本的 semver 范围（如 `"^2.1"`、`">=2.1.0 <3"`、`"2.x"`、`"1.0 - 2.5"`、`"^1 \|\| ^2"`）。不满足时不加载并在管理页显示原因 |
| `renderer` | 字符串或数组，必须是包内相对路径；按顺序拼进同一个作用域执行。只声明 `hooks` 的拓展可以省略 |
| `hooks` | Codex 钩子声明，见上文「Codex 钩子」 |
| `tools` | 给模型的工具声明，见上文「给模型加工具」 |
| `config` | 配置项声明，见上文「拓展配置」 |
| `permissions.routes` | `ctx.call` 能调的路由，需在[路由白名单](#后端调用与路由白名单)内。这是声明约束而不是安全边界 |

包根目录放一个 `README.md`（也认 `README.zh-CN.md` / `README.zh.md`，中文版优先，不分大小写），Codex「拓展」页面的详情
就会在「细节」页签里显示它，形态对齐 VS Code 的扩展详情：「细节」是 README，「设置」是设置面板或通用表单，「功能」列出清单里
接管的能力（工具、钩子、后台、Skills……），右侧栏是标识符、版本、来源与链接。README 支持常用 Markdown（标题、列表、
任务列表、引用、代码块、表格、链接、图片），原始 HTML 当文字显示；链接只放行 http(s) / mailto / 页内锚点，图片只放行 https
与包内 `assets/` 下的文件（写相对路径，如 `![截图](assets/shot.png)`）。最多读前 512 KB。

清单不合法（JSON 错误、入口越出包目录、版本不兼容等）时包不注入，管理页显示「加载失败」和原因。
未知字段会被忽略，后续版本会在清单里增加更多能力面。管理器里，独立拓展用「卸载拓展」，手写的本地包用「删除」移到废纸篓。
整体设计见 [宿主仓的设计文档](https://github.com/wangbingnan136/codex-max/blob/main/docs/plans/2026-10-30-codexpp-extension-system-design.md)。

### 在 Codex 对话里造拓展

不想自己写代码时，可以让 Codex 帮你写：在管理器「拓展」页的「对话造拓展」一栏点「接入 Codex」，然后新开一个 Codex 对话，
直接说需求，例如「帮我做个拓展：图标栏加一个番茄钟」。说「插件」也行，agent 知道这里指的是 codex-max 拓展。

接入后 Codex 多了一个本机 MCP 服务 `codex_plus_extensions`（由 codex-max 主程序以 `--codex-plus-extension-mcp` 运行），提供：

| 工具 | 作用 |
| --- | --- |
| `codexpp_extension_guide` | 创作指南（`assets/extension-creator/guide.md`）、API 版本与可用路由 |
| `codexpp_extension_list` / `codexpp_extension_read` | 列出拓展与加载状态、读回某个拓展的源码 |
| `codexpp_extension_inspect` | 只读查看正在运行的 Codex 页面：关键区域概览，或按文字 / 选择器查元素，返回稳定属性与建议选择器 |
| `codexpp_extension_screenshot` | 截取 Codex 页面的某个元素或整个窗口，写完拓展后确认效果 |
| `codexpp_extension_write` | 写入 `user_scripts/<id>/`（清单由参数生成），立刻热重载并返回加载状态与报错 |
| `codexpp_extension_set_enabled` / `codexpp_extension_reload` | 启停、手动热重载 |

边界：

- 只写用户目录下的拓展包，同名目录必须是同 id 的拓展包才会覆盖；路径只能在包内。
- 大小：agent 逐字写的文本（`content`）单个 256 KiB、合计 1 MiB——这是模型一次工具调用能可靠写出的量，不是安全边界；
  本机已有的文件用 `sourcePath` 复制：图片、音频、字体单个 1 MiB、合计 4 MiB（以 data URL 随页面下发），
  打包产物等文本单个 4 MiB、合计 8 MiB（随页面注入）。用了第三方库的界面让 agent 先用 esbuild 打包成单文件再复制进包。
- 不提供删除，不要的拓展由 agent 停用，文件由你手动删除。
- 只做页内热重载。已加载的旧脚本里有没登记清理函数的，热重载会刷新整个 Codex 页面、可能打断当前对话，
  这时工具不自动重载，会让你在管理器里手动点「热重载」。
- 写入属于 MCP 工具调用，是否每次确认由 Codex 自己的工具审批设置决定。

---

## API 参考

### `codexPlus.version` / `codexPlus.apiVersion`

- `version`：适配层版本，字符串
- `apiVersion`：接口契约版本，数字，当前为 `1`。契约发生破坏性变化时会增加

```js
if (window.codexPlus.apiVersion < 1) {
  window.codexPlus.toast("请升级 codex-max 以使用本拓展", { type: "warn" });
}
```

### `codexPlus.script`

`{ key: string, manifest }`，当前脚本的标识与清单（拓展包才有，单文件脚本为 `null`）。用于诊断与日志。是 getter，脚本初始化结束后再读也能拿到。

### `codexPlus.toast(message, options?)`

右下角提示。

| 选项 | 说明 |
| --- | --- |
| `type` | `info` / `success` / `warn` / `error`，决定边框配色；`info` 与不传等价，用默认外观 |

- 最多同时显示 **3 条**，超出时挤掉最旧的一条（先入先出），剩余几条会自动重排位置
- 单条默认 10 秒后自动消失
- 返回值：`{ ok: boolean, value?: () => void }`。`value` 是「立即关闭这一条」的函数

### `codexPlus.call(route, payload?, options?)`

调用 codex-max 后端，返回 Promise，**失败时 reject**。

```js
try {
  const result = await window.codexPlus.call("/diagnostics/log", { event: "hello" });
} catch (error) {
  console.error(error.message);   // 可读的失败原因
}
```

| 选项 | 说明 |
| --- | --- |
| `timeout` | 毫秒，默认 26000 |

错误归一化说明：底层桥接有两种错误风格（路由层返回 `{status:"failed"}`，面板层返回 `{error}`），这里统一转成 Promise reject，所以你只需 `try/catch`。

**超时只放弃等待，不会取消服务端任务**——桥接协议没有取消通道。另外页面刷新或桥接重连会中断在途请求。

### `codexPlus.registerRowAction(definition, options?)`

在会话行上加一项操作：默认进「更多操作」菜单，也可以画成行上常驻的图标按钮，或者同时出现在归档页的行上。
内置的「删除」（行内按钮）与独立拓展「Markdown 导出」（菜单项和归档页）就是这样注册的。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `label` | 是 | 菜单项文字；行内按钮的可访问标签与悬停提示；归档页按钮的文字 |
| `onActivate` | 二选一 | `(context) => void`，见下 |
| `render` | 二选一 | `({ container, row, session_id, title, close }) => void \| cleanup`：自己往菜单里画一项（如 React 组件），菜单拆掉时调用返回的清理函数（只用于菜单项） |
| `icon` | 否 | 单个字形或 SVG 字符串；不传用 `◇` |
| `placement` | 否 | `"menu"`（默认）或 `"inline"`：画成行上常驻的图标按钮，套 Codex 原生「置顶 / 归档」按钮的外观 |
| `surfaces` | 否 | 出现在哪：`["sidebar"]`（默认，侧栏会话行）、加上 `"archived"` 也画在归档页行的「取消归档」旁（文字按钮） |
| `className` | 否 | 给行内按钮 / 归档页按钮加的类名（样式与识别用） |
| `onMount` | 否 | `({ button, row, session_id }) => void`：行内按钮建好、套原生外观之前调用，可设属性。按钮会随行重建，不要在这里挂监听 |

`onActivate` 收到 `{ row, session_id, title, archived, resolve, close, button?, event? }`：`row` 是该行的 DOM 元素，
`archived` 表示是不是归档页的行；归档页的行未必读得到会话 id，`await resolve()` 会按标题问 codex-max 找到 `{ session_id, title }`。
`close()` 关闭菜单。行内按钮被 React 摘掉时整组按指纹重建。

### `codexPlus.currentSessionId()`

当前打开的 Codex 会话 id；首页、新对话还没有 id 时为空串。拓展实例上同名 `ctx.currentSessionId()`；斜杠命令的
`run(args, context)` 里也有 `context.sessionId`。

### `codexPlus.currentSession()`

当前打开的会话 `{ id, title, hostId, remote }`：`hostId` 是会话所在主机（本机为 `"local"`），`remote` 为真时是远程 / SSH 会话
（本机会话日志里没有它的用量）。

### `codexPlus.registerNavEntry(definition, options?)`

在 Codex 图标栏加一个入口。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `label` | 是 | 可访问标签（也是 `aria-label`） |
| `onActivate` | 是 | 点击时调用 |
| `icon` | 否 | 单个字形或 SVG 字符串 |

> 一般不用直接用它——`registerPage` 会自动配一个入口。手写 `registerNavEntry` 适合「入口只做一件事、不需要独立页面」的场景。

### `codexPlus.registerPage(definition, options?)`

注册一个整页视图，**并自动配一个图标栏入口**。

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `title` | 是 | 页面标题 |
| `render` | 是 | `({ container, close, script }) => void`，**每次打开都调用** |
| `icon` | 否 | 入口图标 |

| 选项 | 说明 |
| --- | --- |
| `navLabel` | 图标栏入口的标签，默认取 `title` |
| `order` | 多个入口之间的排序 |

页面外壳复用内置页面的骨架，所以自动获得：缩放跟随、深浅色主题、图标栏选中态同步、原生选中态压制、窗口 resize 跟随。

> 为什么自动配入口：内置的三个页面（codex-max / 拓展 / 推荐内容）都是「图标栏入口 + 整页」的形态。第三方沿用同一种形态，用户才不会去弹窗里找入口。

### `codexPlus.registerMenuItem(definition, options?)`

在 codex-max 菜单的「主页」面板里加一行。根据你提供的字段决定形态：

**开关形态**：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `label` | 是 | 标题 |
| `onChange` | 是 | `(next: boolean) => void` |
| `description` | 否 | 副标题说明 |
| `toggleValue` | 否 | `() => boolean`，提供当前值 |

**按钮形态**：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `label` | 是 | 标题 |
| `onActivate` | 是 | `({ close }) => void` |
| `description` | 否 | 副标题说明 |
| `buttonLabel` | 否 | 按钮文字，默认「打开」 |

行为说明：

- 注册时如果菜单已经打开，会**立刻补上**
- 菜单重新打开时，开关状态从 `toggleValue()` 重新读取（所以你应当把状态存在自己那边，而不是指望 codex-max 替你保存）
- codex-max 没有把拓展的设置项写进后端配置——需要持久化就自己用 `localStorage` 或调后端

**注册选项**（`register*` 通用的第二个参数）：

| 选项 | 说明 |
| --- | --- |
| `id` | 自定义 id 片段；不传自动生成。同一类别内 id 不能重复 |
| `order` | 排序；内置项永远排在拓展项之前，此值只影响拓展项之间的相对顺序 |
| `scriptKey` | 显式指定归属脚本；默认取当前正在初始化的脚本，一般不用传 |

### `codexPlus.onCleanup(fn)`

注册清理函数。热重载、禁用、删除脚本时，按「脚本逆序 + 注册逆序」执行。

> **注意**：只有当**所有**已加载脚本都注册了清理函数时，热重载才走原地清理。任何一个脚本没注册（或清理抛错、返回 Promise），codex-max 会回退到**整页刷新**。这是为了保证不残留旧实例——也意味着**你注册清理函数能让所有人的重载体验更好**。

### `codexPlus.fail(error)`

主动上报失败。

脚本**初始化期间的同步错误**会被 codex-max 自动捕获并显示在管理页；但 `await` 之后的**异步错误不会**——这类错误要用这个方法上报，否则脚本在管理页会一直显示正常，实际已经死了。

```js
window.codexPlus.call("/thread-usage-history", { session_id })
  .catch((error) => window.codexPlus.fail(error));
```

---

## Orchestrator

这是一个可选的实验拓展。它使用宿主原生模型列表、本机后台、会话写入服务、两个交接工具和 PreToolUse 钩子。在参数设置里分别选择规划模型、执行模型和各自的思考强度，点击「保存设置」。菜单会读取当前配置的模型目录，未指定目录时使用本机模型缓存。切换模型后，不支持的档位回到「模型默认」。原模型不在目录时需重新选择。切换供应商或目录后可点击「刷新列表」。模型调用会产生相应的用量。

1. 打开新对话，在模型列表中选择 Orchestrator。只需回答的问题可以直接由规划模型完成。
2. 需要执行任务时，规划模型调用 `orchestrator__exit_plan_mode`，首轮携带本次请求的 ticket。当前轮结束后，同一对话中的执行模型接收计划。
3. 执行模型可以调用 `orchestrator__enter_plan_mode` 交回复核。每 30 次工具调用、用户插话时，拓展会提醒它复核。连续失败后的交回依赖模型遵循提示。
4. 关闭编排时切到其他模型并发起下一轮，或停用拓展。停用后模型菜单中的拓展条目会移除。普通卸载会保留本机数据目录里的会话阶段及待交接内容。

宿主需要启用拓展工具。按 Codex 的提示确认工具调用和钩子信任。交接时，拓展短暂跟踪发起交接的轮次，确认结束后才开启下一轮。旧宿主未提供工具会话 ID 时，需要配对同一轮的工具调用与结果，代码模式下请在工具内输出结果。工具未获授权、调用参数无法匹配或模型没有按协议调用时，接力可能停止。不要将规划模式当作系统级只读沙箱，钩子仅限制 `apply_patch`。切换到执行模型时，权限仍由宿主管理。

### orchestrator-mode

「Orchestrator 模式与阶段提示」是可单独停用的配套拓展，需同时启用 Orchestrator，建议先升级至 0.1.4。模型和思考强度沿用原版设置。选中 Orchestrator 后，输入框显示就绪、规划、交接中、执行、待复核、交回复核或复核。点击模式按钮选择普通模型即可退出，即使它和规划模型相同。输入框依赖桌面端的模型选择器，宿主接口变化时会恢复原生按钮。

配套拓展通过 `/user-scripts/list` 读取原版配置，通过 `orchestrator` 服务查询阶段和提交交接。它补充规划、执行、复核的角色说明。实际启动下一轮仍由原版负责。需要允许原版的两项交接工具，并在 Codex 中核对和信任 codex-max 的 `PreToolUse`、`Stop` 分发钩子。信任分发钩子会执行所有已启用拓展在该事件注册的脚本。

- 规划时允许只读工具和少量简单查询命令。修改、未知工具、自定义 Shell、重定向和可能写入的检查交给执行模型。钩子只约束宿主实际转交且已识别为编排会话的调用。环境配置、别名和命令副作用仍需由宿主权限与沙箱约束。
- 每个执行轮按工具调用 ID 去重。满 30 次或原版标记用户插话后，只允许调用 `enter_plan_mode` 交回。若执行模型直接结束，首次 Stop 要求补交报告。再次结束时，确认该轮仍在运行后提交一次缺少报告的交接，复核模型需要自行核实结果。原版 0.1.4 会核对执行轮次，避免旧报告或迟到的 Stop 接管新一轮。旧宿主缺少轮次事件时不自动提交。连续失败后的提前交回仍依赖模型遵循协议。
- 页面仅在自己的存储中记住退出标志、复核标记和待绑定的消息 ID。后台在自己的 `dataDir/review-counts.json` 保留最近 256 个执行轮的会话、轮次、调用 ID 和重试标记，普通卸载会保留。停用配套拓展后恢复原版行为。

## 后端调用与路由白名单

`codexPlus.call` 只允许调用白名单内的路由。未列出的路由**即使后端支持也会被拒绝**（这是刻意的：新增路由默认不开放，需要显式决定）。

| 路由 | 用途 |
| --- | --- |
| `/diagnostics/log` | 写一条诊断日志 |
| `/thread-usage-history` | 读会话用量历史 |
| `/usage/history` | 读本机用量历史（要先在设置里开启用量历史，没开时返回 `{ status: "unavailable" }`） |
| `/usage/executions` | 分页、搜索已采集的工具、Skill/MCP 元数据及时间轴，不返回输入输出正文；需要开启本机用量历史。 |
| `/usage/archive` | 用量历史的封存接口，给按日固定 schema 的消费者用；写入只影响它自己的独立数据库（同样要求开启用量历史） |
| `/archived-thread` | 读归档会话 |
| `/export-markdown` | 导出 Markdown |
| `/user-scripts/list` | 读拓展清单 |
| `/cdp/targets` | 列出可注入的 Codex 页面（`main` / `avatar-overlay` / `quick-chat`） |
| `/cdp/evaluate` | 在匹配的 Codex 页面执行 JS 表达式 |
| `/system/cursor-position` | 系统鼠标位置 `{ x, y }`（与 `window.screenX` 同一坐标系，只读；Windows、macOS） |
| `/request-log/recent` | 最近已完成的模型请求 `{ entries }`，按开始时间倒序；`limit` 默认 20、最多 100。每条有 `id`、`model` / `upstreamModel`、`relayName`、`durationMs`、`success`、`statusCode`、`usage.inputTokens` / `outputTokens`、`timestampMs` 等（只读，与托盘「实时请求」同源） |
| `/thread-usage-live` | 会话最近的 token 事件 `{ session_id, last_request_at, events }`，参数同 `/thread-usage-history`。只读 rollout 尾部，可以秒级轮询（只读，与官方拓展包「用量状态栏」同源） |
| `/memory/stats` | 本机进程采样 `{ status, memoryBytes, cpuPercent, pageCpuPercent, lastDeepReclaim, groups }`：`groups` 含 Codex 本体 / MCP 工具与插件 / 模型命令 / 疑似残留进程 / codex-max 自身 / SSH 隧道守护，按内存倒序；只有 Codex 本体计入顶层 `memoryBytes`（只读，与「内存守护」同源；Windows 返回 `unsupported`） |
| `/memory/reclaim` | 让 Codex 页面执行一次 CDP `HeapProfiler.collectGarbage` + `Memory.simulatePressureNotification`，返回 `{ beforeBytes, afterBytes, freedBytes, rssBeforeBytes?, rssAfterBytes? }`；只有用户点「结束这些进程」才会发 SIGTERM，回收本身不结束进程 |
| `/memory/reclaim-deep` | 重新加载主 Codex 页面做深度回收，返回 `{ at, targetId, rssBeforeBytes?, rssAfterBytes? }`；结果写入状态目录，两分钟内由 `/memory/stats` 的 `lastDeepReclaim` 补一次提示 |
| `/memory/orphans/terminate` | 重新采样并只对仍然匹配「ppid 1 + Codex 派生特征」的残留进程发 SIGTERM，返回 `{ terminated, pids, failed }` |
| `/backend/status` | codex-max 版本与连接状态 `{ status, message, version }`（只读） |
| `/settings/public` | 设置的公开子集：`codexPlusVersion`、`codexAppVersion`、`enhancementsEnabled`、`relayProfilesEnabled`、`modelCatalogFingerprint`，以及 `activeProfile { id, name, relayMode, protocol, model, contextWindow, autoCompactLimit, aggregate }`。不含地址、Key 与 config / auth 内容（只读） |
| `/model-catalog/public` | 当前供应商的模型目录：`models`、`modelMetadata`（每模型的 `contextWindow` 等）、`model`、`default_model`、`provider_name`、`model_provider`、`service_tier`。去掉了来源地址与本机路径（只读） |

**写能力没有开放**：`/settings/set`、`/delete`、`/undo` 等都不在名单内。如果你确实需要某个路由，去 codex-max 仓库提 issue 说明用途，不要在脚本里绕过白名单直接调底层桥接（见下方「限制」第 1 条）。

`/usage/history` 的 `days[].breakdowns[]` 中，`usage` 与 `recordCount` 仍统计整组。当 `usage.cachedKnown` 为 `false` 且组内有缓存已知的记录时，`priceableUsage` 单列这些记录的 `inputTokens`、`cachedInputTokens` 和 `outputTokens`，供估算部分费用。明确的零缓存属于已知；字段缺失则不计价。不要将子集加到 `usage`，也不要把部分费用当作完整费用。整组缓存均已知或均未知时，不返回该字段。

`/usage/executions` 接收毫秒时间范围 `[startAt,endAt)`，可传 `scopeSessionId`、`limit`（1 至 200，默认 50）、`kind`（`tool`、`skill`、`mcp`）、`search` 和 `includeActivitySummary`。结果含 `items`、`summary`、`coverage`、`revision` 和 `nextCursor`；搜索仅影响分页与 `summary.matched`。后续页传回同一查询的版本和游标，遇到 `stale` 重读第一页。普通工具名称列表覆盖最近 7 天，更早调用仍计入最近 60 个本地日期的已采集总数；Skill/MCP 列表及时间轴覆盖这个计数范围。`classificationComplete: false` 时计数仅为已采集下限，`null` 不代表零。工具原文及图片读取不属于此接口。

`items[].status` 区分 `pending`、`running`、`completed`、`success`、`failed` 与 `unknown`；`completed` 只表示收到完成回执，不能当作成功。`items[].durationMs` 只在匹配到完成回执时返回，从调用时间起算，缺失为 `null`。

`/cdp/evaluate` 是显式开放的底层注入能力，用来把脚本打进宠物 overlay 这类独立窗口。它**不是**任意 CDP 协议：只能 `Runtime.evaluate`，只能打到 `app://-/index.html` 的 Codex 页面，返回值里也不带 WebSocket URL。调用时必须提供 `kind` 或 `target_id` 其一：

```js
const { targets } = await window.codexPlus.call("/cdp/targets");
await window.codexPlus.call("/cdp/evaluate", {
  kind: "avatar-overlay",
  expression: "window.__myOverlayHook = true",
});
```

---

## 类名与属性契约

`codexPlus.constants` 暴露稳定的类名与属性。**这些值一旦发布不再更名**。

| 键 | 值 | 说明 |
| --- | --- | --- |
| `toastClass` | `codex-delete-toast` | 提示元素 |
| `pageClass` | `codex-plus-page-overlay` | 整页 overlay 根节点 |
| `actionGroupClass` | `codex-session-actions` | 会话行按钮组 |
| `moreMenuClass` | `codex-session-more-menu` | 会话行「更多操作」菜单 |
| `railSelector` | `nav[data-app-navigation-rail]` | Codex 图标栏 |
| `railDestinationSelector` | `[data-sidebar-destination]` | 图标栏原生按钮 |
| `pageNavAttribute` | `data-codex-plus-page-nav` | 页面左导航项属性 |
| `extensionAttribute` | `data-codex-plus-ext` | 拓展节点标记，见下方说明 |

**关于 `extensionAttribute`**：你自己 `appendChild` 进 Codex 容器的节点，应当带上 `data-codex-plus-ext` 属性。codex-max 的扫描调度靠它把你的写入排除在自激循环之外——不带的话，你的每次写入都可能触发一轮全量扫描，严重时会吃满一个 CPU 核（这是真实踩过的 bug，见 issue #1960）。

通过 `register*` 接口创建的节点，codex-max 会自动加上这个属性，你不用管。只有你自己直接往页面插节点时才需要手动加。

---

## 样式

配色走 CSS 变量，直接复用即可自动适配深浅色主题：

```css
.my-ext-panel {
  color: var(--codex-plus-text);
  background: var(--codex-plus-bg-elevated);
  border: 1px solid var(--codex-plus-border);
}
```

自己注入 `<style>` 时，请给节点带唯一 id 前缀（例如 `codex-plus-ext-<你的脚本名>`），避免与内置样式互相覆盖。

复用内置的行样式可以让拓展页面看起来与 codex-max 一致：

```html
<div class="codex-plus-row">
  <div>
    <div class="codex-plus-row-title">标题</div>
    <div class="codex-plus-row-description">说明文字</div>
  </div>
</div>
```

---

## 限制

理解这些能省下大量排查时间：

1. **这不是安全边界。** 脚本跑在 Codex 页面的主世界，和 Codex 自身的 JS 同权。你可以直接调 `window.__codexSessionDeleteBridge` 绕过路由白名单，也可以改任何 DOM。白名单和配额的设计目的是**防误用，不是防恶意**——既然你已经在写脚本，请遵守约定。
2. **每个脚本最多注册 16 项，全局最多 64 项**，超出时 `register*` 会抛错。
3. **`render` 里抛错不会白屏**。codex-max 会捕获并把错误写进该脚本的状态（管理页可见），页面上显示一块错误占位。
4. **回调抛错不会冒泡到点击处理**。所有你提供的回调都经过失败隔离包装，抛错会被记录并上报，但不会影响 codex-max 自身 UI 的可用性。
5. **图标仅支持单个字形或 SVG 字符串**，不接受任意 HTML（注入任意 HTML 会让拓展有机会破坏内置 UI 结构）。

---

## 排查

| 手段 | 用途 |
| --- | --- |
| 管理页「拓展」页 | 每个脚本的加载状态与错误 |
| `window.__codexPlusExtensionFailures` | 最近 100 条拓展失败记录（含脚本归属与调用栈） |
| `window.__codexPlusRegistryLog` | 注册 / 注销流水，最近 200 条 |
| `window.codexPlus.script.key` | 确认自己在哪个脚本上下文里 |

常见现象与原因：

- **脚本显示 `loaded` 但行为异常** → 多半是异步错误被吞了，补上 `codexPlus.fail`
- **`register*` 抛「最多注册 16 项」** → 该脚本注册数量超限，先用 dispose 注销不再需要的项
- **`call` 报「未开放的路由」** → 该路由不在白名单，见[后端调用](#后端调用与路由白名单)
- **`call` 报「Codex 页面尚未连接」** → 桥接还没建立，稍后重试或提示用户刷新页面
- **注册的 UI 不见了** → 宿主被重建了。注册表仍在，下次渲染会自动带上；如果你自己 `appendChild` 的节点，需要自己重挂

---

## 尚未开放的接口

以下能力**当前不可用**，写在文档里是为了避免你去找一个不存在的接口：

| 能力 | 状态 |
| --- | --- |
| Codex 原生 DOM 的操作接口 | 不打算开放。那是脚本自己打补丁的事，codex-max 不对其稳定性作任何承诺 |
| 写类后端路由（`/settings/set`、`/delete` 等） | 未开放，需逐个评估后再决定 |

---

## 附：完整可运行示例

```js
/// <reference types="./codex-plus-extensions" />

// 会话行：把当前会话导出为 Markdown
window.codexPlus.registerRowAction({
  label: "导出 Markdown",
  icon: "⇩",
  onActivate: async ({ session_id, close }) => {
    close();
    try {
      const result = await window.codexPlus.call("/export-markdown", { session_id });
      window.codexPlus.toast(`已导出：${result.path || "完成"}`, { type: "success" });
    } catch (error) {
      window.codexPlus.toast(`导出失败：${error.message}`, { type: "error" });
      window.codexPlus.fail(error);
    }
  },
});

// 整页视图：列出所有已安装拓展
window.codexPlus.registerPage(
  {
    title: "拓展清单",
    render: async ({ container }) => {
      container.innerHTML = `<div class="codex-plus-row">正在加载…</div>`;
      try {
        const result = await window.codexPlus.call("/user-scripts/list");
        const scripts = result.scripts || [];
        container.innerHTML = scripts.length
          ? scripts.map((s) => `
              <div class="codex-plus-row">
                <div>
                  <div class="codex-plus-row-title">${s.name}</div>
                  <div class="codex-plus-row-description">${s.key} · ${s.enabled ? "已启用" : "已停用"}</div>
                </div>
              </div>`).join("")
          : `<div class="codex-plus-row">没有已安装的拓展。</div>`;
      } catch (error) {
        container.innerHTML = `<div class="codex-plus-row">加载失败：${error.message}</div>`;
      }
    },
  },
  { navLabel: "拓展清单", icon: "≡" },
);

// 菜单项：一个开关
let autoExport = false;
window.codexPlus.registerMenuItem({
  label: "自动导出",
  description: "开启后每次回答结束自动导出",
  toggleValue: () => autoExport,
  onChange: (next) => { autoExport = next; },
});
```
