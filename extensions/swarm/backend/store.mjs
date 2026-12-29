import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Board, LEAD } from './board.mjs';

// Only index the small roster files at startup. Read a board when a member needs it.
export const valid = id => typeof id === 'string' && /^[a-zA-Z0-9][\w-]{0,127}$/.test(id);
export function createStore(dataDir, emit, log = () => {}) {
  const root = path.join(dataDir, 'boards');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const index = new Map(), active = new Map();
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !valid(entry.name)) continue;
    try {
      const dir = path.join(root,entry.name);
      // A crash can land board lines before their workers are in members.json.
      // Complete that exact local transaction before accepting any new posts.
      const pending = path.join(dir,'pending.json');
      if (fs.existsSync(pending)) {
        const {offset, lines, data} = JSON.parse(fs.readFileSync(pending,'utf8'));
        if (!Number.isSafeInteger(offset) || offset < 0 || typeof lines !== 'string' ||
            data?.members?.[LEAD]?.conversation_id !== entry.name) throw Error('待恢复记录损坏');
        const board = path.join(dir,'board.jsonl');
        const size = fs.statSync(board,{throwIfNoEntry:false})?.size || 0;
        if (size < offset || size - offset > Buffer.byteLength(lines)) throw Error('恢复位置异常，已保留原文件');
        if (size > offset) {
          const written = fs.readFileSync(board).subarray(offset);
          if (!written.equals(Buffer.from(lines).subarray(0,written.length))) throw Error('留言文件已变化，无法自动恢复');
        }
        fs.appendFileSync(board,Buffer.from(lines).subarray(size-offset),{mode:0o600,flush:true});
        writeAtomic(dir,'members.json',data);
        fs.unlinkSync(pending);
      }
      const data = JSON.parse(fs.readFileSync(path.join(dir, 'members.json'), 'utf8'));
      if (data.members[LEAD]?.conversation_id !== entry.name) throw Error('队长身份不匹配');
      for (const m of Object.values(data.members)) if (valid(m.conversation_id)) index.set(m.conversation_id, entry.name);
    } catch (e) { log('Swarm', entry.name, e.message); }
  }
  function writeAtomic(dir, name, data) {
    const tmp = path.join(dir, randomUUID() + '.tmp');
    try {
      fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
      fs.renameSync(tmp, path.join(dir, name));
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  function syncOverview(dir, b) {
    if ('savedOverview' in b && b.overview?.as_of_seq === b.savedOverview?.as_of_seq &&
        b.overview?.headline === b.savedOverview?.headline) return;
    if (b.overview) writeAtomic(dir,'view.json',b.overview);
    else fs.rmSync(path.join(dir,'view.json'),{force:true});
    b.savedOverview = b.overview;
  }
  function save(b) {
    if (!valid(b.id)) throw Error('本机会话 ID 无效');
    const dir = path.join(root, b.id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const fresh = b.posts.slice(b.saved || 0);
    const pending = path.join(dir,'pending.json');
    if (fs.existsSync(pending)) throw Error('有尚未完成的写入，请重载蜂群以恢复');
    const data = { title: b.title, cwd: b.cwd, head: b.head, held: b.held, stallAt: b.stallAt,
      draft: b.draft, revising: b.revising, overview: b.overview, lastAlert: b.lastAlert,
      monitor: b.monitor, feedback: b.feedback, launchErrors:b.launchErrors,
      members: Object.fromEntries(b.members) };
    if (fresh.length) {
      const lines = (b.partial ? '\n' : '') + fresh.map(p => JSON.stringify(p) + '\n').join('');
      const file = path.join(dir, 'board.jsonl');
      if (b.truncateAt != null) {
        fs.copyFileSync(file, path.join(dir, randomUUID() + '.partial'), fs.constants.COPYFILE_EXCL);
        fs.truncateSync(file, b.truncateAt);
        delete b.truncateAt;
      }
      const offset = fs.statSync(file, {throwIfNoEntry:false})?.size || 0;
      writeAtomic(dir,'pending.json',{offset,lines,data});
      fs.appendFileSync(file, lines, { mode: 0o600, flush:true });
      b.partial = false;
      b.saved = b.posts.length;
    }
    writeAtomic(dir,'members.json',data);
    if (fresh.length) fs.unlinkSync(pending);
    syncOverview(dir,b);
    for (const m of b.members.values()) index.set(m.conversation_id, b.id);
    active.set(b.id, b);
    emit('changed', { id: b.id, ids: [...b.members.values()].map(m => m.conversation_id) });
  }
  function load(id) {
    const dir = path.join(root, id);
    const data = JSON.parse(fs.readFileSync(path.join(dir, 'members.json'), 'utf8'));
    const b = new Board(id, data.cwd, data.title);
    b.held = !!data.held;
    b.stallAt = data.stallAt ?? -1;
    for (const field of ['draft','revising','overview','lastAlert','monitor','feedback','launchErrors']) b[field] = data[field];
    b.members = new Map(Object.entries(data.members));
    for (const m of b.live) {
      // Up to 0.3.0 a single bookmark represented both a reminder and a wake.
      m.last_wake_seq ??= m.last_park_blocked_seq || 0;
      if (m.wake_mode === 'working') {
        if (m.name === LEAD && b.draft && !b.authors.length) { b.end(m, 'complete'); continue; }
        b.held = true;
        if (m.turn || (m.startedAt && !m.recovering))
          m.recovering = {turn:m.turn, asked:m.asked, direct:m.direct, posted:m.posted, since:m.startedAt};
        b.end(m, 'stopped');
      }
    }
    let raw = '';
    try { raw = fs.readFileSync(path.join(dir, 'board.jsonl'), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const lines = raw.split('\n');
    for (const [i, line] of lines.entries()) {
      if (!line) continue;
      let p;
      try {
        p = JSON.parse(line);
      } catch {
        if (i !== lines.length - 1) throw Error('留言记录损坏，已保留原文件，行号 ' + (i + 1));
        b.truncateAt = Buffer.byteLength(raw.slice(0, raw.lastIndexOf('\n') + 1));
        break;
      }
      if (p?.seq !== b.head + 1 || typeof p.text !== 'string' || (p.agent !== 'user' && !b.members.has(p.agent))) throw Error('留言记录无效，行号 ' + (i + 1));
      b.posts.push(p);
    }
    if (data.head > b.head || b.live.some(m => m.last_read_seq > b.head || m.brief > b.head)) throw Error('留言记录缺失，请检查原文件');
    b.saved = b.posts.length;
    b.partial = b.truncateAt == null && !!raw && !raw.endsWith('\n');
    syncOverview(dir,b);
    active.set(id, b);
    return b;
  }
  return {
    save,
    ids: () => [...index.keys()],
    known: id => index.has(id),
    open(id, cwd, title) {
      if (!valid(id)) throw Error('本机会话 ID 无效');
      if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw Error('仅支持本机项目');
      if (index.has(id) || fs.existsSync(path.join(root, id, 'members.json'))) throw Error('已有蜂群记录，不能覆盖');
      return new Board(id, cwd, title);
    },
    get(id) {
      const key = index.get(id);
      if (!key) return {};
      const b = active.get(key) || load(key);
      const m = [...b.members.values()].find(m => m.conversation_id === id);
      return m ? { b, m } : {};
    },
  };
}
