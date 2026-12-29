import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const dir = new URL('../extensions/separate-goal/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('codexpp.json', dir), 'utf8'));
const source = readFileSync(new URL(manifest.renderer[0], dir), 'utf8');

function mount(...hosts: any[]) {
  const disposers: Function[] = [];
  let scan: Function, key: Function;
  const ctx = {
    composer: { editorFrom: (target: unknown) => hosts.find(h => h.editor === target)?.editor },
    effect(fn: Function) { disposers.push(fn()); },
    onScan(fn: Function) { scan = fn; },
    listen(_: unknown, event: string, fn: Function) { assert.equal(event, 'keydown'); key = fn; },
  };
  vm.runInNewContext(source, { document: { querySelectorAll: () => hosts.map(h => h.editor) }, codexPlus: { extension: (apply: Function) => apply(ctx) } });
  return { hosts, scan: () => scan(), slash: (target: unknown) => key({ key: '/', target }),
    stop: () => disposers.reverse().forEach(fn => fn()) };
}

// 模拟原生注册 hook。命令注销按引用匹配；Goal 的回调由当前替换关系派生。
function composer(host: string, submenu = false) {
  const editor: any = {};
  const open = () => host + ':goal';
  const select = () => host + ':persistent';
  const other = { id: 'plan', onSelect: () => host + ':plan' };
  const goal: any = { id: 'goal' };
  let commands: any[] = [other, goal];
  let changes = 0;
  function update(fn: Function) {
    const next = fn(commands);
    if (next !== commands) changes++;
    commands = next;
    const replacement = commands.find(c => c.replacesCommand === 'goal');
    goal.onSelect = replacement ? replacement.onSelect : open;
    goal.submenu = replacement?.submenu;
  }
  const registered: any = { current: [] };
  const deps: any = { current: [update, 'persistent', 'persistent', 'Persistent'] };
  const commandNode: any = {
    memoizedProps: { getModelOptions() {}, selectModel: select },
    memoizedState: { memoizedState: registered, next: { memoizedState: deps } },
  };
  const tree: any = {
    memoizedProps: { commands: { modes: { onOpenGoalEditor: open } },
      composerContext: { composerController: { view: { dom: editor } } } },
    child: { child: { sibling: { child: commandNode } } },
  };
  const root: any = {};
  const branch: any = { type: 'div', return: root, sibling: { child: tree } };
  root.child = branch;
  editor.__reactFiber$test = root;
  function register(replacesCommand = 'goal') {
    const cmd = { id: 'persistent', enabled: true, replacesCommand,
      ...(submenu ? { submenu: { sections: () => [select] } } : { onSelect: select }) };
    registered.current = [cmd];
    update(() => [other, goal, cmd]);
    return cmd;
  }
  const cmd = register();
  return { editor, cmd, registered, deps, register, root, tree, branch, goal, other, open, select,
    changes: () => changes, commands: () => commands, remove: () => update((list: any[]) => list.filter(c => !registered.current.includes(c))) };
}

test('本地和 SSH 各用自己的 Goal 回调，保留原生 Persistent 以及其他命令', () => {
  assert.equal(manifest.id, 'separate-goal');
  const a = composer('local'), b = composer('ssh');
  assert.equal(b.goal.onSelect(), 'ssh:persistent');
  const app = mount(a, b);
  assert.equal(a.goal.onSelect(), 'local:goal');
  assert.equal(b.goal.onSelect(), 'ssh:goal');
  assert.equal(b.cmd.onSelect!(), 'ssh:persistent');
  assert.equal(a.other.onSelect(), 'local:plan');
  assert.equal(b.commands()[2], b.cmd);
  app.scan(); app.slash(b.editor);
  assert.equal(b.changes(), 2);
  app.stop();
  assert.equal(b.goal.onSelect(), 'ssh:persistent');
  assert.equal(a.goal.onSelect(), 'local:persistent');
  const again = mount(a);
  assert.equal(a.goal.onSelect, a.open);
  again.stop();
  assert.equal(a.goal.onSelect, a.select);
});

test('可选模型子菜单仅保留在 Persistent，原生卸载不会遗留命令', () => {
  const a = composer('local', true);
  assert.ok(a.goal.submenu);
  const app = mount(a);
  assert.equal(a.goal.onSelect, a.open);
  assert.equal(a.goal.submenu, undefined);
  assert.equal(a.cmd.submenu!.sections()[0](), 'local:persistent');
  a.remove(); app.stop();
  assert.deepEqual(a.commands().map(c => c.id), ['plan', 'goal']);
});

test('切换模型、晚挂载、输入框移除与再次挂载', () => {
  const app = mount();
  const a = composer('ssh');
  app.hosts.push(a); app.scan();
  assert.equal(a.goal.onSelect, a.open);
  const newCommand = a.register();
  app.slash(a.editor);
  assert.equal(a.goal.onSelect, a.open);
  app.hosts.pop(); app.scan();
  assert.equal(newCommand.replacesCommand, 'goal');
  app.hosts.push(a); app.scan();
  assert.equal(a.goal.onSelect, a.open);
  newCommand.replacesCommand = 'other';
  app.stop();
  assert.equal(newCommand.replacesCommand, 'other');
});

test('只处理 React 已提交的分支，不触碰相邻输入框', () => {
  const a = composer('local'), b = composer('other');
  const staleRoot = { alternate: a.root, stateNode: { current: a.root } };
  a.editor.__reactFiber$test = staleRoot;
  a.branch.sibling = { memoizedProps: { "data-codex-composer-root": "" }, child: b.tree, sibling: { child: a.tree } };
  const app = mount(a);
  assert.equal(a.goal.onSelect, a.open);
  assert.equal(b.goal.onSelect, b.select);
  app.stop();
});

test('缺少必要标记、只读命令或非 Goal 替换均不改动', () => {
  const a = composer('a'), b = composer('b'), c = composer('c'), d = composer('d');
  a.deps.current[1] = 'other';
  Object.freeze(b.cmd);
  c.register('plan');
  d.registered.current = [];
  const app = mount(a, b, c, d, { editor: {} });
  app.scan(); app.stop();
  assert.equal(a.goal.onSelect, a.select);
  assert.equal(b.goal.onSelect, b.select);
  assert.equal(c.commands()[2].replacesCommand, 'plan');
  assert.equal(d.goal.onSelect, d.select);
});

test('侧边聊天和云任务保留原生行为', () => {
  const a = composer('side'), b = composer('cloud');
  a.tree.memoizedProps.goal = { isSideChat: true };
  b.tree.memoizedProps.commands.modes.composerMode = 'cloud';
  const app = mount(a, b);
  assert.equal(a.goal.onSelect, a.select);
  assert.equal(b.goal.onSelect, b.select);
  app.stop();
});

test('React 延迟提交或重复计算时，停用和切换对话仍恢复替换关系', () => {
  const a = composer('local');
  const queue: Function[] = [];
  const update = a.deps.current[0];
  a.deps.current[0] = (fn: Function) => queue.push(() => update((list: any[]) => {
    fn(list);
    return fn(list);
  }));
  const app = mount(a);
  app.scan();
  assert.equal(queue.length, 1);
  queue.shift()!();
  assert.equal(a.goal.onSelect, a.open);
  assert.equal(a.changes(), 2);
  app.stop();
  queue.shift()!();
  assert.equal(a.goal.onSelect, a.select);
  assert.equal(a.changes(), 3);
  const again = mount(a);
  again.stop();
  queue.forEach(run => run());
  assert.equal(a.cmd.replacesCommand, 'goal');
});

test('原生命令晚于 ref 注册时可重试，内嵌的另一个输入框不受影响', () => {
  const a = composer('local'), b = composer('nested');
  const node = a.tree.child.child.sibling.child;
  a.tree.child = {memoizedProps: {'data-codex-composer-root': ''}, child: b.tree.child.child.sibling.child, sibling: { child: { child: node } }};
  a.remove();
  const app = mount(a);
  assert.equal(b.goal.onSelect, b.select);
  a.commands().push(a.cmd);
  app.scan();
  assert.equal(a.goal.onSelect, a.open);
  app.stop();
  assert.equal(a.goal.onSelect, a.select);
});
