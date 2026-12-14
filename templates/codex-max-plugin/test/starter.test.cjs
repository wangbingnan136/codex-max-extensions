const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../plugin/main.js"), "utf8");

test("按钮显示提示，重绘或停用后不会遗留按钮与监听", () => {
  const children = new Set();
  const messages = [];
  let slot;
  const container = {
    appendChild: (button) => children.add(button),
  };
  const document = {
    createElement(tagName) {
      assert.equal(tagName, "button");
      const listeners = new Map();
      return {
        addEventListener: (type, callback) => listeners.set(type, callback),
        removeEventListener(type, callback) {
          assert.equal(listeners.get(type), callback);
          listeners.delete(type);
        },
        click: () => listeners.get("click")?.(),
        remove() { children.delete(this); },
      };
    },
  };
  const ctx = {
    registerSlot: (definition) => { slot = definition; },
    toast: (message) => messages.push(message),
  };
  vm.runInNewContext(source, { document, window: { codexPlus: { extension: (start) => start(ctx) } } });

  assert.equal(slot.slot, "composer.above");
  for (let expectedClicks = 1; expectedClicks <= 2; expectedClicks++) {
    const cleanup = slot.render({ container });
    assert.equal(children.size, 1);
    const [button] = children;
    assert.equal(button.type, "button");
    assert.equal(button.textContent, "打个招呼");
    button.click();
    assert.equal(messages.length, expectedClicks);
    assert.equal(messages.at(-1), "你好，Codex Max！");
    cleanup();
    assert.equal(children.size, 0);
    button.click();
    assert.equal(messages.length, expectedClicks);
  }
});
