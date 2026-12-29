# codex-max 独立拓展

**把 Codex 的工作台，装成你顺手的样子。**

从输入框里的图片胶囊，到会话整理、任务面板和用量观察。24 个拓展分别打包，可单独安装、升级和卸载。

[浏览拓展官网](https://wangbingnan136.github.io/codex-max-extensions/) · [下载最新发布](https://github.com/wangbingnan136/codex-max-extensions/releases/latest) · [阅读开发文档](docs/API.md)

## 快速安装

1. 使用支持独立拓展接口的 codex-max，打开 **功能增强 → 官方目录与导入**。
2. 从官方目录安装，或在[最新发布](https://github.com/wangbingnan136/codex-max-extensions/releases/latest)下载所需拓展的 ZIP 后导入。选择对应插件的 ZIP，无需解压。
3. 安装前查看权限。旧宿主如已内置同名功能，请勿重复安装；当前目录完整功能需要支持第五阶段拓展接口的宿主。

## 拓展图鉴

按用途选装。标为「推荐组合」的 8 项对应发布目录的推荐配置，其他功能可按需补充。

### 写作与对话

| 拓展 | 能做什么 | 标记 |
| --- | --- | --- |
| [Orchestrator 双模型编排](extensions/orchestrator) | 在模型列表中选择 Orchestrator，让两个模型在同一对话中分工规划与执行。每 30 次工具调用或用户插话时提示复核。设置页自动列出可用模型和各自支持的思考强度。 | 原生权限 / 独立后台 |
| [Orchestrator 模式与阶段提示](extensions/orchestrator-mode) | 配合 Orchestrator 使用。显示对话阶段，规划时限制写入，执行到期后要求复核。调用计数保存在本机，普通卸载保留。 | 独立后台 |
| [图片附件胶囊](extensions/image-capsule) | 像 agy-max 一样将粘贴/添加的图片以行内胶囊 [图片 N] 插入输入框光标处，支持悬停预览、点击放大、退格同步删除，并在发送时按正文顺序重排图片且向模型注入精确编号映射。 | 单独选择 |
| [分开 Goal 和 Persistent](extensions/separate-goal) | 让 /goal 打开原生目标编辑器，/persistent 继续使用持续模式。适用于本地和 SSH 对话，不改模型配置，不保存会话内容。停用后恢复原生命令行为。 | 原生权限 |
| [角落计划便签](extensions/plan-corner-note) | 将原生 update_plan 悬浮待办搬到右上角「更改」卡片下方，常驻展示当前步骤、单步耗时与总体进度，不挡聊天和输入框；支持按住标题栏自由拖动、记忆位置与一键归位，折叠及深浅主题自适应，停用后立即恢复原生待办。 | 单独选择 |
| [后续建议](extensions/reply-suggestions) | 在输入框上方给出最后一条回复的 3 到 5 条可点击后续消息，回复流式输出时先隐藏；点击后只填入输入框草稿，不会自动发送。停用后不再注入生成指令，也不再显示建议。 | 推荐组合 |
| [对话居中宽度](extensions/conversation-view) | 让对话内容与输入框居中。按窗口可用空间自动收窄，停用后恢复原来的布局。 | 单独选择 |
| [侧边对话保存](extensions/side-chat-save) | 本地侧聊回复结束后自动收纳在主对话下方，支持折叠、归档与删除。旧版临时侧聊保存后还可独立为主对话。卸载拓展后已保存的侧聊仍保留。 | 推荐组合 / 原生权限 / 独立后台 |
| [轮次回退](extensions/turn-rewind) | 在回答菜单中撤销本轮及后续轮次的可恢复操作，AI 报告全部完成后才截断会话。仅支持本地聊天；恢复记录保存在本机，不是系统快照。实验性功能。 | 原生权限 |
| [切换对话保留位置](extensions/thread-scroll-restore) | 切换对话时恢复上一次浏览位置。 | 原生权限 |
| [Markdown 导出](extensions/markdown-export) | 在侧栏及归档会话的操作菜单内导出 Markdown。文件保存位置由你选择。 | 推荐组合 |

### 项目与会话

| 拓展 | 能做什么 | 标记 |
| --- | --- | --- |
| [Swarm 蜂群](extensions/swarm) | 输入 /swarm 自动派工，蜂群协作工具默认免审批。支持点名唤醒、成员管理和关系回放。运行消耗模型额度，普通卸载保留本机记录和 Git 副本。 | 原生权限 / 独立后台 |
| [任务面板](extensions/task-board) | 管理任务、状态与关联的 Codex 对话。任务数据保存在本机，每个任务一个 Markdown 文件；普通卸载会保留这些文件，清除数据时的保留范围取决于宿主版本。 | 独立后台 |
| [会话删除](extensions/session-delete) | 在会话列表悬停显示删除按钮，并支持撤销。本机会话删除后可在提示里撤销；远端/SSH 会话永久删除，始终要确认。 | 推荐组合 / 原生权限 |
| [会话创建时间与项目](extensions/thread-id-badge) | 在侧栏会话标题前显示本地创建时间和项目名称。无法确认的字段留空。 | 单独选择 |
| [侧栏环境切换器](extensions/sidebar-env-filter) | 在侧栏顶栏标题旁以零占位小胶囊和下拉菜单按默认本机/远程、指定 SSH 服务器或自定义项目分组筛选侧栏，支持菜单内新建分组并自由移动本机与远程项目。 | 单独选择 |
| [已安装插件](extensions/installed-plugins) | 在 Codex 新标签页的「文件 / 终端 / 变更」旁加入插件入口，浏览、搜索和筛选已安装插件，并将插件提及或示例提示词填入聊天草稿。 | 单独选择 |
| [SSH 连接守护](extensions/ssh-connection-guard) | 在支持启动恢复的宿主上，重启 Codex 后自动恢复已开启自动连接的 SSH 主机；连续失败达到阈值后暂停自动连接；首次连通且没有远程项目时添加默认项目。停用后停止监控，已有项目和暂停状态保留。 | 单独选择 |

### 用量与运行

| 拓展 | 能做什么 | 标记 |
| --- | --- | --- |
| [用量状态栏](extensions/usage-statusline) | 根据 Codex 本地会话记录显示本轮缓存命中率、首 token 延迟、估算文字速度和上下文占用。支持消息用量、缓存热度估计与按聊天自动压缩。 | 推荐组合 / 独立后台 |
| [用量统计](extensions/usage-dashboard) | 汇总本机 Token、缓存和耗时，展示模型单价、用量趋势和官方额度。需要在 Codex 设置中允许读取本机用量历史。 | 推荐组合 |
| [内存守护](extensions/memory-guard) | 在输入框下方显示 Codex 自身的内存与 CPU，点开可看各进程排名，回收页面 JS 堆、深度回收（重新加载页面），并单独列出 codex-max 自身、SSH 隧道守护和疑似残留进程。 | 推荐组合 |
| [容量不足自动重试](extensions/capacity-auto-retry) | 模型容量不足时自动点击最新对话横幅里的重试按钮，并在浮标上显示等待、暂停和次数上限状态。 | 单独选择 |
| [闪电加速](extensions/relay-fast) | 新建 GPT 对话时可在首条消息发送前选择 Fast 或 Ultrafast。每个对话单独设置，默认关闭，切换后从下一条消息生效。悬停可查看 Magpie 回执，单凭回执无法判断提速。切换非 GPT 模型时清除该对话的加速档位。套餐拒绝 Ultrafast 时可在当前对话降级并重发。 | 独立后台 |

### 外观

| 拓展 | 能做什么 | 标记 |
| --- | --- | --- |
| [配色主题](extensions/color-themes) | 在「配色主题」里选择内置主题或用 $codex-theme 生成的主题卡片。自定义卡片可单独绑定背景图，保留按钮、正文与代码配色，深浅模式跟随 Codex。 | 推荐组合 |

## 兼容性、权限与数据

- 「分开 Goal 和 Persistent」需要原生权限。它只调整本地和 SSH 主对话里的命令，遇到无法识别的命令结构时保留宿主行为。
- 「Swarm 蜂群」使用原生权限访问本机 Codex 会话。配置拓展 MCP 后，在新对话首条发送 `/swarm 任务`，默认直接派工，蜂群四个工具按会话免审批。通过 Alt+S 打开面板，可逐人换模型、私聊、暂停或回放。独立 Git 副本包含本地修改和未忽略的新文件，普通卸载保留记录与副本。详见[使用说明](extensions/swarm/README.md)。
- 「配色主题」可配合 [codex-theme Skill](skills/codex-theme/SKILL.md) 使用。在 macOS 上安装该 Skill 后，输入 `$codex-theme 做一套低饱和蓝灰主题`。打开配色页时，拓展通过 `/user-scripts/list` 读取自己的配色配置。点卡片启用，点「原生跟随」恢复。主题包和配色备份保存在 `~/.config/codex-max/extension-data/color-themes/`。
- Orchestrator 为可选实验拓展。先在拓展设置里选择规划和执行模型，再选用 Orchestrator 新建对话。允许两项交接工具，并按需信任 PreToolUse 钩子。旧宿主需要保留成对的工具调用与结果。详情见[编排说明](docs/API.md#orchestrator)。
- 「Orchestrator 模式与阶段提示」需同时启用原版 Orchestrator。它读取原版模型设置，在输入框显示阶段。规划限制和到期交回需要信任 codex-max 的 PreToolUse 和 Stop 分发钩子。普通卸载保留本地计数。见[使用与限制](docs/API.md#orchestrator-mode)。
- 会话删除、侧边对话保存、轮次回退及切换会话保留位置使用原生权限。原生接口随宿主版本变化，旧宿主可能拒绝安装。轮次回退为实验性功能。
- 用量统计需要允许读取本机用量历史。SSH 连接保护与环境筛选使用宿主共享的连接状态接口，可以分别安装。
- 任务面板与侧边对话保存从 1.1.0 起由各自后台管理数据。兼容宿主首次启动时迁移旧任务和侧聊账本。普通卸载会保留这些数据。部分宿主在清除拓展数据时仍会保留任务文件和侧聊账本，具体以宿主版本为准。
- 只安装可信来源的 ZIP。拓展的页面脚本及后台可在本机运行，权限和数据用途以对应清单与宿主提示为准。

沿用 [AGPL-3.0](LICENSE) 和[第三方声明](THIRD_PARTY_NOTICES.md)。

## 插件开发标准

第一次写插件？从[独立插件模板](templates/codex-max-plugin/README.md)开始。复制到自己的仓库，就能运行测试、打包单插件 ZIP 并在 codex-max 里试装，无需检出宿主源码。

本仓说的「拓展」就是插件。目标是：**写、测、装、发一个插件只需要本仓，不检出、不修改 codex-max。** 宿主只提供机制，包括加载、生命周期、权限、安装卸载、数据目录和公共数据接口；功能和策略都写在插件里。完整接口见 [docs/API.md](docs/API.md)。

### 1. 按顺序找能力

1. **宿主现成接口**：`ctx` 的插槽、事件、配置、存储、会话读写等，见 [docs/API.md](docs/API.md)。
2. **别的插件提供的服务**：对方用 `ctx.provide("名字", 能力)` 提供，你在 `inject` 里声明依赖，见[拓展间服务](docs/API.md#拓展间服务)。不读对方的目录，不调对方的私有函数。
3. **自己的 Node 后台**：本机文件、子进程、定时任务、读写 Codex 主目录，都写在 `backend/main.mjs` 里，见[常驻后台](docs/API.md#常驻后台)。要共享给别的插件，就在 `backend.provides` 里登记。
4. **以上都做不到，才动宿主**：只有需要宿主特权时（Codex 调试通道、安装与授权、宿主独占的数据），才给宿主补一个最窄的通用接口，接口里不能出现任何包名。同时更新宿主的类型正本，以及本仓的 [docs/API.md](docs/API.md) 和 [types/](types/codex-plus-extensions.d.ts)。下一个同类插件应该只改本仓。

`ctx.native` 是过渡接口，直接暴露 Codex 内部对象，会随 Codex 版本变化，没有兼容承诺。前三步能解决就不要用它。确实要用，就在清单里声明 `"permissions": { "native": true }`，并为 Codex 升级后接口失效准备降级方案。

### 2. 目录和清单

```text
extensions/<id>/
  codexpp.json        # 清单，id 与目录名一致
  main.js             # 页面脚本
  backend/main.mjs    # 可选：常驻后台
  cleanup.mjs         # 可选：卸载时撤回包外改动
  assets/             # 可选：图片、字体等
tests/<id>.test.ts    # 单元测试
```

```json
{
  "id": "my-feature",
  "name": "我的功能",
  "version": "1.0.0",
  "description": "一句话说清做什么、数据存在哪、卸载后留下什么。",
  "engines": { "codexpp": 1 },
  "renderer": ["main.js"],
  "backend": { "script": "backend/main.mjs" }
}
```

- `id` 只能用字母、数字、`-` 和 `_`。`version` 用三段式，每次发布都要提高，管理器只会更新到更高的版本。
- `permissions.routes` 只写真正调用的宿主路由，而且必须在[路由白名单](docs/API.md#后端调用与路由白名单)里。用不到就不写。
- 包内不能有符号链接、点开头的文件和 `node_modules`。最多 256 个文件，压缩前后都不超过 16 MiB。后台只能用 Node 24 内置模块和包内文件。
- 编辑器补全：在脚本开头写 `/// <reference path="../../types/codex-plus-extensions.d.ts" />`。

### 3. 生命周期和数据

- 页面上的监听、计时器、按钮和订阅都通过 `ctx` 注册，卸载时宿主会自动撤销。自己创建的资源，用 `ctx.effect` 返回清理函数。详见[生命周期契约](docs/API.md#生命周期契约最重要的一节)。
- 私有文件放在后台的 `dataDir`（`~/.config/codex-max/extension-data/<id>/`）。普通卸载会保留，用户选择清除数据时删除。缓存放在 `dataDir/cache/`，卸载即删。专属凭据的文件名列在 `privateData.credentials` 里，卸载即删。
- 页面偏好用 `ctx.storage`。IndexedDB 只能用 `codex-plus-<id>` 这个名字，并在 `privateData.indexedDB` 里声明。
- Codex 主目录取 `process.env.CODEX_HOME`，没有设置时是 `~/.codex`。不要假设 codex-max 自己的目录布局。
- 改了包外的东西（Codex 配置、模型目录等），就声明 `"cleanup": "cleanup.mjs"`。宿主用 Node 执行它，并传入 `CODEX_HOME` 和 `CODEX_MAX_EXTENSION_DATA_DIR`。这个脚本必须能重复执行，只撤销能确认是自己做的改动，失败时返回非零退出码。
- 停用不删数据。卸载只撤回自己的改动，保留用户的修改和别的插件的资源。

### 4. 红线

- 不读别的包的目录、存储键或私有状态。要共享数据就走服务。
- 不 import 宿主源码，不要求宿主按你的包名写分支，不让宿主凭插件自报的开关放行权限。
- 测试不碰用户真实的账号、会话和配置。

### 5. 测试

- 每个包一份 `tests/<id>.test.ts`，用 `node:test` 写，Node 24 直接运行，只使用临时目录。
- 后台逻辑写成带注入点的工厂或纯函数（例如可以传入 `codexHome`、`dataDir` 和打开链接的函数），测试直接调用，不启动真实的 Codex。
- 发布前逐项验证这些情形：停用、卸载、保留设置后重装、清除数据、从旧版升级、用户改过同名配置。

### 6. 本地试装和发布

```bash
npm ci
npm test
python3 -B -m unittest discover -s tests -p 'test_*.py'
python3 -B scripts/render_catalog.py --check
python3 build.py --out "dist/<tag>" --previous-catalog "dist/<上一版>/catalog.json"
```

- 每个 PR 和 `main` 的每次推送都会由 GitHub Actions 自动执行以上测试、目录核对和试打包，见 [`test.yml`](.github/workflows/test.yml)。它不比对上一版的版本号，发布前仍要在本地核对。
- 发布前用上一版的 `catalog.json` 校验各包版本。内容发生变化的 ZIP 必须提高版本号。输出目录须为空或尚未创建。首次在本地试打包可省略 `--previous-catalog`。
- 试装：在 codex-max 管理器里打开 **功能增强 → 官方目录与导入**，导入单个 ZIP。要预览整份目录，就在启动管理器时把 `CODEX_MAX_EXTENSION_CATALOG` 设为 `dist/<tag>` 的绝对路径。
- 发布：`main` 只接受测试通过的提交，不能直接推送，先开 PR 合并。然后把 `dist/<tag>/catalog.json` 和全部 ZIP 作为 GitHub Release 附件，命令是 `gh release create <tag> --latest dist/<tag>/catalog.json dist/<tag>/*.zip`。构建本身不会上传。

### 7. 维护介绍页

更新拓展清单后，运行 `python3 scripts/render_catalog.py` 刷新 README 功能表和 `docs/index.html`。提交前运行 `python3 scripts/render_catalog.py --check` 核对两处内容。视觉样式在 `docs/site.css`。

GitHub 仓库的 **Settings → Pages** 选择 **Deploy from a branch**，发布源设为 `main` 的 `/docs`。部署后打开官网链接确认首页与目录可访问。
