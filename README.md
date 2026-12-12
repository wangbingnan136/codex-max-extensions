# codex-max 独立拓展

每个子目录对应一个可单独安装的 ZIP。维护拓展和运行测试无需检出宿主。沿用上游的 [AGPL-3.0](LICENSE) 和[第三方声明](THIRD_PARTY_NOTICES.md)。

| 目录 | 功能 | 推荐组合 |
| --- | --- | --- |
| `extensions/color-themes` | 配色与壁纸 | 是 |
| `extensions/memory-guard` | 内存守护 | 是 |
| `extensions/reply-suggestions` | 后续建议 | 是 |
| `extensions/usage-statusline` | 用量状态栏 | 是 |
| `extensions/relay-fast` | 中转模型的加速档位，会修改模型目录，卸载时按目录撤回 | 单独选择 |
| `extensions/capacity-auto-retry` | 容量错误自动重试，可配置间隔和次数 | 单独选择 |
| `extensions/conversation-view` | 主对话和输入框居中宽度 | 单独选择 |
| `extensions/usage-dashboard` | 用量统计、模型单价和额度 | 是 |
| `extensions/markdown-export` | 侧栏、归档会话导出 Markdown | 是 |
| `extensions/thread-id-badge` | 侧栏创建时间和项目名 | 单独选择 |
| `extensions/installed-plugins` | 插件侧栏、技能与提示词填入草稿 | 单独选择 |
| `extensions/task-board` | 任务面板、任务读写与关联对话 | 单独选择 |
| `extensions/ssh-connection-guard` | SSH 连续失败后暂停自动连接，首次连通补默认项目 | 单独选择 |
| `extensions/sidebar-env-filter` | 侧栏按本机、远程或指定服务器筛选 | 单独选择 |
| `extensions/session-delete` | 会话列表的删除按钮，本机会话可撤销 | 是 |
| `extensions/side-chat-save` | 自动保存 Side Chat 并收纳在主对话下方，卸载保留已存侧聊 | 是 |
| `extensions/turn-rewind` | 回答菜单里的轮次回退（实验性） | 单独选择 |
| `extensions/thread-scroll-restore` | 切换对话时恢复上次浏览位置 | 单独选择 |
| `extensions/image-capsule` | 在输入框光标处插入 `[图片 N]` 行内胶囊，发送时按正文顺序重排图片并向模型注入编号映射 | 单独选择 |

## 安装

从 [最新发布页](https://github.com/wangbingnan136/codex-max-extensions/releases/latest) 下载单个 ZIP，或通过支持独立拓展的管理器选择安装。包声明的权限可在安装前查看。使用可信来源的拓展，后台与页面脚本能在本机运行代码。

完整的 19 项功能需要支持第五阶段拓展接口的宿主，此时宿主已没有内置拓展。两个 SSH 拓展依赖宿主共享的连接状态接口，可单独或同时安装。会话删除、侧边对话保存、轮次回退、切换对话保留位置声明了 `native` 权限，旧版宿主仍内置这些功能，会拒绝安装。旧版如已内置同名功能，请勿重复安装。用量统计还需要本机用量历史授权。任务面板和侧边对话保存从 1.1.0 起由各自的后台保存数据：普通卸载会保留，选择清除数据时删除。旧版宿主保存的任务和侧聊账本，新版宿主首次启动时会搬进拓展数据目录。

## 插件开发标准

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
python3 build.py --out "dist/<tag>"   # 用空目录，生成 catalog.json 和每个包的 ZIP
```

- 试装：在 codex-max 管理器里打开 **功能增强 → 官方目录与导入**，导入单个 ZIP。要预览整份目录，就在启动管理器时把 `CODEX_MAX_EXTENSION_CATALOG` 设为 `dist/<tag>` 的绝对路径。
- 发布：提交并推送后，把 `dist/<tag>/catalog.json` 和全部 ZIP 作为 GitHub Release 附件，命令是 `gh release create <tag> --latest dist/<tag>/catalog.json dist/<tag>/*.zip`。构建本身不会上传。
