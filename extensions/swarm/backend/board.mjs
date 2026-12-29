// The board is synchronous. Only the runtime can schedule a Codex turn.
export const LEAD = 'coordinator';
export const LIMIT = 600;
const validName = /^[a-z0-9][a-z0-9_-]{0,23}$/;
const groupOf = name => name.match(/^(.+)-\d+$/)?.[1];
const spoken = text => text.replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)|\x60[^\x60\n]*\x60/g, ' ');
const words = text => [...spoken(text).matchAll(/(?:^|[^\w@./-])@([a-z0-9][\w-]*)/gi)].map(m => m[1].toLowerCase());
const requests = new WeakMap();
function targets(post) {
  if (!requests.has(post)) requests.set(post, new Set(words(post.text)));
  return requests.get(post);
}
export function message(text) {
  if (typeof text !== 'string' || !text.trim()) throw Error('消息不能为空');
  if (Buffer.byteLength(text.trim()) > 65536) throw Error('单条消息最多 64 KiB，请改发文件路径');
  return text.trim();
}
export function assignments(board, { name, brief = '', tasks = [], n }) {
  if (!Array.isArray(tasks) || tasks.length > LIMIT || (n != null && (!Number.isInteger(n) || n < 1 || n > LIMIT || tasks.length)))
    throw Error('tasks 和 n 只能选一个，每次 1–600 人');
  if (typeof brief !== 'string') throw Error('任务简报必须是文字');
  name = typeof name === 'string' ? name.trim().replace(/^@/, '') : '';
  if (!validName.test(name) || /^(?:all|user|coordinator|name|mention)$|^coordinator-/.test(name)) throw Error('请用小写字母或数字开头，最多 24 位，可含 - 和 _，不能使用保留名');
  const count = tasks.length || n || 1;
  if (board.authors.length + count > LIMIT) throw Error('最多 600 名在册工人，请先结束已完成的工人');
  return Array.from({ length: count }, (_, i) => {
    const id = tasks.length || count > 1 ? name + '-' + (i + 1) : name;
    if (!validName.test(id) || board.members.has(id)) throw Error('@' + id + ' 名字过长或已使用，已结束的名字也不能复用');
    if (board.members.has(groupOf(id)) || board.live.some(m => groupOf(m.name) === id)) throw Error('@' + id + ' 与组名冲突');
    const task = tasks.length ? [brief, message(tasks[i])].filter(Boolean).join('\n\n') : message(brief) + (count > 1 ? '\n分组序号 ' + (i + 1) + '/' + count : '');
    return { name: id, text: message('@' + id + ' ' + task) };
  });
}
export function member(name, id, extra = {}) {
  return { name, conversation_id: id, role: name === LEAD ? LEAD : 'worker', workspace_mode: 'inherit',
    wake_mode: 'working', wait_since: 0, last_read_seq: 0, last_nudged_seq: 0, last_park_blocked_seq: 0, last_wake_seq: 0,
    killed: false, ...extra };
}
export class Board {
  constructor(id, cwd, title) {
    this.id = id;
    this.cwd = cwd;
    this.title = title;
    this.members = new Map([[LEAD, member(LEAD, id)]]);
    this.posts = [];
    this.held = false;
    this.stallAt = -1;
    this.locks = new Map();
  }
  get live() { return [...this.members.values()].filter(m => !m.killed); }
  get authors() { return this.live.filter(m => m.name !== LEAD && !m.support); }
  get quiet() {
    return !this.held && !this.finished && !this.draft && this.authors.length > 0 &&
      !this.members.get(LEAD).cut_off && this.live.every(m => m.support || (!m.held && !m.waitingForUser && m.wake_mode !== 'working'));
  }
  get head() { return this.posts.at(-1)?.seq || 0; }
  get finished() {
    if (this.members.get(LEAD).reopened) return false;
    const p = this.posts.findLast(p => p.agent === LEAD || p.kind === 'brief');
    return !!p && !p.kind && /^(?:@[\w-]+[,:]?\s+)*\[done\]/i.test(p.text);
  }
  recipients(post, directOnly = false) {
    if (post.recipients && !directOnly) return post.recipients;
    if (post.kind === 'brief') return words(post.text).slice(0,1);
    const names = targets(post);
    return [...this.members.values()].filter(m => {
      if (m.name === post.agent || m.brief > post.seq || m.retiredAt < post.seq) return false;
      const group = groupOf(m.name);
      return (!directOnly && names.has('all')) || names.has(m.name) || (group && names.has(group) && !this.members.has(group));
    }).map(m => m.name);
  }
  summary() {
    const last = new Map(), counts = new Map(), latest = new Map();
    for (const p of this.posts) {
      if (p.kind === 'brief') continue;
      last.set(p.agent, p);
      counts.set(p.agent,(counts.get(p.agent) || 0) + 1);
      if (/^(?:@[\w-]+[,:]?\s+)*\[(done|blocked|stall)\]/i.test(p.text)) latest.set(p.agent,p);
    }
    const members = [...this.members.values()].map(u => {
      const p = last.get(u.name);
      const state = u.killed ? 'killed' : u.cut_off || u.failure || u.held ? 'stopped' : u.wake_mode === 'working' ? 'working' : 'waiting';
      const { inbox, delivery, recovering, ...publicMember } = u;
      return { ...publicMember, state, last_post_seq:p?.seq, lastPost:p && {seq:p.seq,text:p.text.slice(0,400),time:p.time},
        postsCount:counts.get(u.name) || 0, unread:u.killed ? 0 : this.unread(u) };
    });
    const tasks = members.filter(u => u.brief && !u.support).map(u => {
      const p = latest.get(u.name);
      let status = u.state;
      if (p && p.seq >= (u.assignmentSeq || u.brief) && !u.failure && !u.held)
        status = /\[done\]/i.test(p.text) ? 'done' : 'blocked';
      if (u.failure) status = 'blocked';
      return { name:u.name, brief:this.posts[u.brief-1]?.text.slice(u.name.length+2, 500) || u.label,
        status, seq:u.brief };
    });
    return { members, tasks };
  }
  interested(m, p, mode) {
    if (p.kind === 'brief' || p.agent === m.name) return false;
    if (m.support === 'monitor') return false;
    if (m.support === 'narrator') return true;
    if (mode === 'anything') return true;
    return this.recipients(p).includes(m.name);
  }
  pending(m, mode = 'mentions') {
    return this.posts.slice(m.last_read_seq).filter(p => this.interested(m, p, mode));
  }
  unread(m) {
    let count = 0;
    for (let i=m.last_read_seq; i<this.head; i++) {
      const p = this.posts[i];
      if (p.kind !== 'brief' && p.agent !== m.name) count++;
    }
    return count;
  }
  append(m, text, kind) {
    if (m.name === LEAD) delete m.reopened;
    const p = { seq: this.head + 1, agent: m.name, text, time: new Date().toISOString(), ...(kind ? { kind } : {}) };
    p.recipients = this.recipients(p);
    if (!kind && targets(p).has('all')) p.broadcast = true;
    this.posts.push(p);
    for (const u of kind === 'brief' ? this.live : [m]) {
      if (u.last_read_seq === p.seq - 1) u.last_read_seq++;
      if (u.wait_since === p.seq - 1) u.wait_since++;
    }
    return p;
  }
  add(by, workers) {
    const briefs = workers.map(w => this.append(by, w.text, 'brief'));
    workers.forEach(({ worker }, i) => {
      Object.assign(worker, { last_read_seq: this.head, wait_since: this.head, last_nudged_seq: this.head, brief: briefs[i].seq });
      this.members.set(worker.name, worker);
    });
    return briefs;
  }
  post(m, input) {
    let text = message(input);
    if (/(?:^|[^\w-])@(?:<[^>\s]*>|(?:name|mention)(?![\w-]))/i.test(spoken(text))) throw Error('请用真实成员名，示例请放在反引号里');
    const warnings = [...new Set(words(text))].filter(name => name !== 'all' && !this.live.some(u => u.name === name || (!this.members.has(name) && groupOf(u.name) === name)))
      .map(name => '@' + name + (this.members.has(name) ? ' 已结束' : ' 不在蜂群内'));
    if (m.name === 'user') {
      if (warnings.length) throw Error(warnings[0]);
      if (!words(text).length) {
        if (/(?:^|[^\w-])@/.test(spoken(text))) throw Error('请指定有效成员或 @all');
        text = message('@all ' + text);
      }
    }
    if (m.support === 'narrator') throw Error('解说员只能用 overview 更新总览');
    if (m.support === 'monitor') {
      const target = this.members.get(text.match(/^@([\w-]+)\s+\[stall\]\s+/)?.[1]);
      const refs = [...text.matchAll(/#(\d+)/g)].map(v => Number(v[1]));
      if (!this.quiet || this.lastAlert === this.head || !target || target.support || target.killed ||
          words(text).length !== 1 || !refs.length || refs.some(i => i < 1 || i > this.head))
        throw Error('停滞时请用 @成员 [stall] 原因 #编号 提醒一名在册成员');
    }
    const post = this.append(m, text);
    for (const name of post.recipients) {
      const target = this.members.get(name);
      if (target?.held) warnings.push('@' + name + ' 已暂停，用户恢复前不会收到唤醒，请勿等待');
      if (target && !target.killed && !target.support) target.assignmentSeq = post.seq;
    }
    if (m.support === 'monitor') this.lastAlert = post.seq;
    m.posted = true;
    delete m.unposted;
    const rings = this.held || this.finished ? [] : this.live.filter(u => !u.held && !u.cut_off && !u.failure && !u.waitingForUser && u.wake_mode !== 'working' && post.seq > u.wait_since && this.interested(u, post, u.wake_mode));
    for (const u of rings) u.wake_mode = 'working';
    return { post, warnings, rings };
  }
  read(m, { since, limit = 20, seqs } = {}) {
    if (seqs !== undefined) {
      if (!Array.isArray(seqs) || !seqs.length || seqs.length > 200 || seqs.some(n => !Number.isSafeInteger(n) || n < 1)) throw Error('seqs 需要 1–200 个正整数');
      const posts = [...new Set(seqs)].sort((a,b) => a-b).map(n => this.posts[n-1]).filter(Boolean);
      if (posts.length > 1 && posts.reduce((n,p) => n + Buffer.byteLength(p.text), 0) > 65536) throw Error('指定留言合计超过 64 KiB，请分批读取');
      return { posts, more: false };
    }
    const from = since ?? m.last_read_seq;
    if (!Number.isSafeInteger(from) || from < 0 || !Number.isInteger(limit) || limit < 1 || limit > 200) throw Error('since 必须是非负整数，limit 为 1–200');
    const posts = [];
    let length = 0;
    for (const p of this.posts.slice(from, from + limit)) {
      // Account for JSON escaping, non-ASCII content and the envelope. Never
      // advance beyond what this call returns. One large post still travels alone.
      length += Buffer.byteLength(JSON.stringify(p)) + 1;
      if (posts.length && length > 10 * 1024 - 256) break;
      posts.push(p);
    }
    const missed = from > m.last_read_seq && this.posts.slice(m.last_read_seq, from).find(p => this.interested(m, p, 'mentions'))?.seq;
    const last = posts.at(-1)?.seq ?? from;
    if (!missed) m.last_read_seq = Math.max(m.last_read_seq, Math.min(this.head, last));
    return { posts, more: last < this.head, ...(missed ? { missed, hint: '有漏读的点名，请不带 since 调用 read_board' } : {}) };
  }
  wait(m, mentionsOnly, since) {
    if (since != null && (!Number.isSafeInteger(since) || since < 0 || since > this.head)) throw Error('since 超出留言板范围');
    const mode = mentionsOnly === false ? 'anything' : 'mentions';
    // Only read_board can advance the cursor. A stale since cannot reopen a read post.
    const pending = this.pending(m, mode);
    m.asked = mode;
    if (pending.length && m.last_park_blocked_seq < pending.at(-1).seq) {
      m.last_park_blocked_seq = pending.at(-1).seq;
      return '先 read_board，有未读消息 ' + pending.map(p => '#' + p.seq).join(' ');
    }
    return '本轮结束后待命，' + (mode === 'anything' ? '有新帖' : '被点名') + '时唤醒。请立即结束本轮。';
  }
  start(m, turn) {
    m.wake_mode = 'working';
    m.turn = turn;
    m.startedAt = Date.now();
    m.posted = false;
    for (const key of ['asked','cut_off','failure','unposted','activity','waitingForUser']) delete m[key];
  }
  release(m) {
    for (const [file, owner] of this.locks) if (owner === m.name) this.locks.delete(file);
  }
  end(m, how, said = '') {
    this.release(m);
    // A worker can finish with a wait instruction instead of spending a model step
    // on the result of an MCP call. Never parse quoted posts or direct user turns.
    const marker = how === 'complete' && !m.posted && !m.direct && !m.support && m.name !== LEAD &&
      /^\[\[swarm_wait(:any)?\]\]$/.exec(String(said || '').trim());
    const requested = m.asked || (marker && (marker[1] ? 'anything' : 'mentions'));
    m.wake_mode = how !== 'complete' || m.support === 'monitor' ? 'mentions' :
      m.support === 'narrator' ? 'anything' : requested || 'mentions';
    m.wait_since = m.last_read_seq;
    m.lastTurn = m.turn || m.lastTurn;
    delete m.turn;
    delete m.asked;
    delete m.activity;
    delete m.waitingForUser;
    if (how === 'failed') m.failure = said || '启动失败';
    else if (how === 'stopped') m.cut_off = true;
    else if (!requested && !m.posted && !m.support && m.name !== LEAD && !m.direct) m.unposted = '本轮没有发帖';
    if (how === 'complete') return this.ringPending(m);
  }
  ringPending(m) {
    if (this.held || this.finished || m.held || m.killed || m.cut_off || m.failure || m.wake_mode === 'working' || m.last_wake_seq >= this.head) return;
    const p = this.pending(m, m.wake_mode).at(-1);
    if (!p || p.seq <= m.last_wake_seq) return;
    m.wake_mode = 'working';
    return p;
  }
  stall() {
    const lead = this.members.get(LEAD);
    if (this.held || this.finished || this.stallAt === this.head || lead.cut_off || lead.failure || !this.quiet) return;
    const reasons = this.authors.flatMap(m => {
      // Only explicit reports belong on the board. Ordinary silence is standby.
      const issue = m.failure || (m.cut_off && '中断');
      return issue ? ['@' + m.name + ' ' + issue] : [];
    });
    if (!reasons.length) return;
    this.stallAt = this.head;
    return reasons.join('\n');
  }
}
