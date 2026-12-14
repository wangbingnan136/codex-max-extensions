# 5 分钟做出第一个 Codex Max 插件

把本目录（包括 `.gitignore`）复制到自己的仓库根目录。无需检出或修改宿主，也不用安装 npm 依赖。打包需要 Python 3.9+，测试需要 Node.js 24+，试装需要带独立拓展管理器的 Codex Max。

## 1. 先跑通示例

```sh
node --test
python3 build.py
```

打开 **功能增强 → 官方目录与导入**，导入 `dist/hello-codex-max-1.0.0.zip`，然后启用。输入框上方会出现「打个招呼」按钮；点击应显示提示。禁用应移除按钮；启用或热重载后应只出现一个按钮。单测模拟宿主接口，以上界面效果仍要在客户端确认。

## 2. 改成自己的插件

- `plugin/codexpp.json`：首次发布前改掉示例 `id`、名称和描述。之后保持 `id` 不变，升级时提高 `version`。用到新宿主接口时，按文档更新 `engines.codexpp`。
- `plugin/main.js`：功能通过 `window.codexPlus.extension` 同步注册。新建的按钮、监听等要在撤下时清理。插件不要依赖宿主内部 DOM 结构，也不要给模板加用不到的权限。
- `test/starter.test.cjs`：改完功能后更新测试。宿主字段、事件和可用位置见 [Codex Max 拓展 API](https://github.com/wangbingnan136/codex-max-extensions/blob/main/docs/API.md)。

打包器只收 `plugin/`，清单位于 ZIP 根目录。README、测试、Git 元数据不会进包。同版本需要重打时，用 `python3 build.py --out dist/rebuild` 输出到新目录；不要覆盖已经发给用户的同版本制品。

## 3. 更新与发布

将按钮提示改成可区分的新文案、更新测试并把清单版本提高到 `1.0.1`。重新打包并导入新 ZIP，确认管理器显示新版、提示已变化，且按钮没有重复。最后禁用一次确认能卸载界面。

把验证过的 ZIP 上传到你自己 GitHub 仓库的版本 Release。独立发布不会自动加入官方目录，用户目前可以手动下载和导入 ZIP。
