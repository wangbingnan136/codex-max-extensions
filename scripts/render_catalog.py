"""Generate README's feature catalog and the GitHub Pages landing page."""
from html import escape as h
from pathlib import Path
import argparse
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from build import RECOMMENDED

REPO = "https://github.com/wangbingnan136/codex-max-extensions"
PAGES = "https://wangbingnan136.github.io/codex-max-extensions/"
RELEASE = REPO + "/releases/latest"
GROUPS = {
    "写作与对话": ("orchestrator", "orchestrator-mode", "image-capsule", "separate-goal", "plan-corner-note", "reply-suggestions", "conversation-view", "side-chat-save", "turn-rewind", "thread-scroll-restore", "markdown-export"),
    "项目与会话": ("swarm", "task-board", "session-delete", "thread-id-badge", "sidebar-env-filter", "installed-plugins", "ssh-connection-guard"),
    "用量与运行": ("usage-statusline", "usage-dashboard", "memory-guard", "capacity-auto-retry", "relay-fast"),
    "外观": ("color-themes",),
}
data = {}
for path in (ROOT / "extensions").glob("*/codexpp.json"):
    record = json.loads(path.read_text(encoding="utf-8"))
    if record["id"] != path.parent.name:
        raise SystemExit(f"目录与清单 ID 不一致：{path}")
    data[record["id"]] = record
ids = [key for group in GROUPS.values() for key in group]
if len(ids) != len(set(ids)) or set(ids) != set(data) or RECOMMENDED - data.keys():
    raise SystemExit("目录分组需要和现有拓展清单逐项对应")

def badges(key):
    record = data[key]
    flags = ["推荐组合"] if key in RECOMMENDED else []
    if record.get("permissions", {}).get("native"):
        flags.append("原生权限")
    if record.get("backend"):
        flags.append("独立后台")
    return flags

def markdown_table(keys):
    lines = ["| 拓展 | 能做什么 | 标记 |", "| --- | --- | --- |"]
    for key in keys:
        record = data[key]
        name = record["name"].replace("|", r"\|")
        desc = record["description"].replace("|", r"\|").replace("\n", " ")
        tags = " / ".join(badges(key)) or "单独选择"
        lines.append(f"| [{name}](extensions/{key}) | {desc} | {tags} |")
    return "\n".join(lines)

count = len(data)
intro = f"""# codex-max 独立拓展

**把 Codex 的工作台，装成你顺手的样子。**

从输入框里的图片胶囊，到会话整理、任务面板和用量观察。{count} 个拓展分别打包，可单独安装、升级和卸载。

[浏览拓展官网]({PAGES}) · [下载最新发布]({RELEASE}) · [阅读开发文档](docs/API.md)

## 快速安装

1. 使用支持独立拓展接口的 codex-max，打开 **功能增强 → 官方目录与导入**。
2. 从官方目录安装，或在[最新发布]({RELEASE})下载所需拓展的 ZIP 后导入。选择对应插件的 ZIP，无需解压。
3. 安装前查看权限。旧宿主如已内置同名功能，请勿重复安装；当前目录完整功能需要支持第五阶段拓展接口的宿主。

## 拓展图鉴

按用途选装。标为「推荐组合」的 {len(RECOMMENDED)} 项对应发布目录的推荐配置，其他功能可按需补充。
"""
catalog = "\n\n".join(f"### {name}\n\n{markdown_table(keys)}" for name, keys in GROUPS.items())
compat = """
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
"""
readme = ROOT / "README.md"
old = readme.read_text(encoding="utf-8")
suffix = old[old.index("## 插件开发标准"):].rstrip()
readme_content = intro + "\n" + catalog + "\n" + compat + "\n" + suffix + "\n"

def entry(key):
    record = data[key]
    name, desc, version = (h(record[k]) for k in ("name", "description", "version"))
    tags = "".join(f"<span>{h(flag)}</span>" for flag in badges(key))
    return (f'<li class="extension" id="{key}"><div class="ext-title"><h3><a href="{REPO}/tree/main/extensions/{key}">{name}</a></h3>'
            f'<span class="version">v{version}</span></div><p>{desc}</p><div class="ext-meta"><code>{key}</code>{tags}</div></li>')

groups = "\n".join(
    f'<section class="group" id="group-{n}" aria-labelledby="group-title-{n}"><h2 id="group-title-{n}">{h(name)}'
    f'<span>{len(keys):02}</span></h2><ul class="extension-list">{"".join(entry(key) for key in keys)}</ul></section>'
    for n, (name, keys) in enumerate(GROUPS.items(), 1)
)
nav = "".join(f'<a href="#group-{n}">{h(name)}</a>' for n, name in enumerate(GROUPS, 1))
page = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="codex-max 的独立拓展目录，从图片胶囊、对话管理与任务面板，到用量、SSH 和外观，按需安装。">
<meta name="theme-color" content="#272d29">
<meta property="og:title" content="codex-max 独立拓展">
<meta property="og:description" content="从输入框到项目侧栏，按需组装你的 Codex 工作台。">
<title>codex-max 独立拓展 · 拓展目录</title>
<link rel="stylesheet" href="site.css">
</head>
<body>
<a class="skip" href="#main">跳到主要内容</a>
<header class="top"><div class="shell mast"><a class="brand" href="./"><span aria-hidden="true">⊞</span> codex-max <small>独立拓展</small></a>
<nav aria-label="主导航"><a href="#catalog">拓展目录</a><a href="#install">安装</a><a href="{REPO}">GitHub</a></nav></div></header>
<main id="main">
<section class="hero"><div class="shell hero-layout">
<div><p class="kicker">codex-max 的模块化工作台</p><h1>把工作台装成<br>你顺手的样子。</h1>
<p class="lead">用图片对齐上下文，用任务串起对话，用实时数据掌握模型开销。{count} 个独立拓展，由你决定装哪几个。</p>
<div class="actions"><a class="button primary" href="#catalog">浏览全部拓展</a><a class="button secondary" href="{RELEASE}">下载 ZIP</a></div></div>
<figure class="workbench">
<div class="mock-top"><span class="dots" aria-hidden="true">● ● ●</span><span>Codex / web-client</span><span>示意</span></div>
<div class="mock-body"><div class="mock-side"><strong>当前项目</strong><span>对话记录</span><span class="selected">界面走查</span><span>发布清单</span></div>
<div class="mock-main"><strong>界面走查</strong><p>用任务跟进修改，再回到关联对话。</p><div class="mock-tasks"><span>✓ 对照现有交互</span><span>○ 验证移动端</span></div><div class="mock-input">请对比 <span>▧ 图片 1</span> 和 <span>▧ 图片 2</span> 的布局。</div></div></div>
<figcaption>图片胶囊 · 任务面板 · 会话侧栏</figcaption></figure>
</div></section>
<section class="shell catalog" id="catalog" aria-labelledby="catalog-title">
<div class="section-head"><div><p class="kicker">拓展图鉴</p><h2 id="catalog-title">从你最常做的事开始</h2></div><p>推荐组合有 {len(RECOMMENDED)} 项。每项拓展都有独立版本，点名称可查看源码和清单。</p></div>
<nav class="jump" aria-label="按功能跳转">{nav}</nav>
{groups}
</section>
<section class="install" id="install"><div class="shell install-layout"><div><p class="kicker">快速安装</p><h2>只装你想用的功能</h2><a class="button secondary" href="{RELEASE}">打开发布页</a></div>
<div><ol><li>打开 codex-max 的<strong>功能增强 → 官方目录与导入</strong>。</li><li>在目录中选择一个拓展，或下载对应 ZIP 后导入。</li><li>查看权限和宿主兼容性，再安装启用。</li></ol>
<p>完整目录需要支持第五阶段接口的宿主。旧版已内置同名功能时，避免重复安装。普通卸载会保留任务文件和侧聊账本。清除数据时的保留范围取决于宿主版本。</p></div></div></section>
</main>
<footer class="shell footer"><span>codex-max 独立拓展</span><nav aria-label="项目资源"><a href="{REPO}/blob/main/docs/API.md">开发文档</a><a href="{REPO}/blob/main/LICENSE">AGPL-3.0</a><a href="{REPO}/issues">反馈问题</a></nav></footer>
</body></html>
"""
parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
options = parser.parse_args()
orch = ROOT / "extensions/orchestrator"
settings = """<!-- Generated from settings.js by scripts/render_catalog.py -->
<style>body{margin:0;background:transparent}</style>
<body><script>
""" + (orch / "settings.js").read_text(encoding="utf-8") + """
(async () => {
  const manager = window.codexPlusManager;
  const dark = value => value === "dark";
  const config = await manager.config.get();
  orchSettings({
    container: document.body, config, dark: dark(await manager.theme()),
    load: () => manager.backend.call("models"),
    save: values => manager.config.set(values),
    onConfig: handler => manager.config.onChange(handler),
    onTheme: handler => manager.onTheme(value => handler(dark(value))),
  });
})().catch(() => { document.body.textContent = "无法打开模型设置，请重新打开设置页。"; });
</script></body>
"""
for path, content in ((readme, readme_content), (ROOT / "docs/index.html", page), (orch / "settings.html", settings)):
    if options.check:
        if not path.exists() or path.read_text(encoding="utf-8") != content:
            raise SystemExit(f"需重新生成：{path.relative_to(ROOT)}")
    elif not path.exists() or path.read_text(encoding="utf-8") != content:
        path.write_text(content, encoding="utf-8")
print(f"{count} extensions across {len(GROUPS)} groups")
