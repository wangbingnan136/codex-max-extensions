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

完整的 19 项功能需要支持第五阶段拓展接口的宿主，此时宿主已没有内置拓展。两个 SSH 拓展依赖宿主共享的连接状态接口，可单独或同时安装。会话删除、侧边对话保存、轮次回退、切换对话保留位置声明了 `native` 权限，旧版宿主仍内置这些功能，会拒绝安装。旧版如已内置同名功能，请勿重复安装。用量统计还需要本机用量历史授权。任务面板卸载后会保留用户创建的任务文件。

## 构建和验收

使用 Node.js 24、npm 和 Python 3。运行 `npm ci`、`npm test`、`python3 build.py`。打包仅用 Python 标准库，生成 `dist/catalog.json` 和 19 个独立 ZIP。发布时应先在空的输出目录构建，再将该目录中的索引和所有引用的 ZIP 一起作为发布附件。构建本身不会上传。

在支持独立拓展的 codex-max 管理器里打开 **功能增强 → 官方目录与导入**，直接导入单个 ZIP。要本地预览整份目录，在启动管理器进程时设置 `CODEX_MAX_EXTENSION_CATALOG` 为此仓库的 `dist` 绝对路径。新版拓展需提高对应 `codexpp.json` 的三段式版本号。更新只安装版本号更高的包。

## 编写可卸载的拓展

- 清单文件在 ZIP 根目录。目录名与清单 ID 一致。包内禁止符号链接，限 256 项，压缩和解压总量各限 16 MiB。
- 需要 Codex 内部模块或宿主页面运行时（会话行、删除确认、扫描、原生服务等）时，在清单声明 `"permissions": { "native": true }` 后用 `ctx.native`。这些接口随 Codex 版本变化，没有兼容承诺；`ctx.native.postJson` 只放行 `permissions.routes` 里声明的后端路由。
- 页面监听、计时器和服务用宿主的 `ctx` 绑定生命周期。自行创建的资源用 `ctx.effect` 返回清理函数。
- 私有文件放在宿主分配的 `dataDir` 下，缓存放到 `cache/`。在 `privateData.credentials` 里列出专属凭据文件的文件名，网页设置使用 `ctx.storage`，专用数据库名用 `codex-plus-<id>`。
- 需要撤回包外变更时，声明 `"cleanup": "cleanup.mjs"`。宿主用 Node 执行该文件，传入 `CODEX_HOME` 和 `CODEX_MAX_EXTENSION_DATA_DIR`。脚本必须可重复执行，只撤销仍能确认归属的改动。清理失败返回非零退出码。
- 测试使用临时目录。发布前分别验证停用、卸载、保留设置重装、清除数据、旧版升级和用户修改同名配置的情形。
