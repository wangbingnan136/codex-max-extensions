import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const { DatabaseSync } = await import('node:sqlite').catch(() => ({}));

// The submission hook can omit sandbox and approval. Read only this team's
// latest turn context so restricted leaders do not spawn full-access workers.
export function leaderScope(home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), lead) {
  const turn = lead.turn || (lead.wake_mode !== 'working' && lead.lastTurn);
  const hook = turn && lead.scopeTurn === turn ? lead : {};
  const fallback = { sandbox:hook.sandbox || 'read-only', approvalPolicy:hook.approval || 'on-request' };
  if (!turn || !DatabaseSync) return fallback;
  const file = path.join(home, 'state_5.sqlite');
  if (!fs.existsSync(file)) return fallback;
  let db, fd;
  try {
    db = new DatabaseSync(file,{readOnly:true});
    const row = db.prepare('SELECT rollout_path FROM threads WHERE id = ? AND archived = 0').get(lead.conversation_id);
    if (!row?.rollout_path) return fallback;
    const target = fs.realpathSync(row.rollout_path);
    if (!target.startsWith(fs.realpathSync(path.join(home,'sessions')) + path.sep) ||
        !target.endsWith(lead.conversation_id + '.jsonl')) return fallback;
    fd = fs.openSync(target,'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, 4*1024*1024));
    const count = fs.readSync(fd,buf,0,buf.length,size-buf.length);
    for (const line of buf.toString('utf8',0,count).split('\n').reverse()) {
      if (!line.includes('"turn_context"')) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      const context = entry.payload;
      if (entry.type !== 'turn_context' || !context) continue;
      if (context.turn_id !== turn) return fallback;
      if (context.collaboration_mode?.mode === 'plan') throw Error('请切到执行模式再派工');
      // Keep the controller's display metadata out of worker launch parameters.
      if (typeof context.model === 'string' && context.model) {
        lead.model = context.model;
        lead.effort = typeof context.effort === 'string' ? context.effort : undefined;
      }
      const sandbox = context.sandbox_policy?.type;
      return { sandbox:['read-only','workspace-write','danger-full-access'].includes(sandbox) ? sandbox : 'read-only',
        approvalPolicy:context.approval_policy || fallback.approvalPolicy };
    }
  } finally { db?.close(); if (fd != null) fs.closeSync(fd); }
  return fallback;
}

const families = ['kimi-k3.1-pro', 'glm-5.4', 'deepseek-v4.1-flash', 'minimax-m4', 'step-5'];
const normalized = s => s.toLowerCase().replace(/^deepseekv/, 'deepseek-v');
export function transport(home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')) {
  let block;
  try {
    block = fs.readFileSync(path.join(home, 'config.toml'), 'utf8')
      .split(/^\s*(?=\[)/m).find(s => /^\[\s*mcp_servers\.["']?codex_plus_extensions["']?\s*\]/.test(s));
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (!block || !/^\s*(command|url)\s*=/m.test(block)) return 'missing';
  return /^\s*enabled\s*=\s*false\b/m.test(block) ? 'disabled' : 'enabled';
}
export function models(home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')) {
  const entries = new Map();
  let catalog = 'magpie-models.json', profile, section = '';
  try {
    for (const line of fs.readFileSync(path.join(home, 'config.toml'), 'utf8').split('\n')) {
      if (/^\s*\[/.test(line)) section = line.match(/^\s*\[profiles\.["']?([\w-]+)["']?\]/)?.[1] || null;
      const pair = line.match(/^\s*(profile|model_catalog_json)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:#.*)?$/);
      if (section == null || !pair) continue;
      const value = pair[2][0] === '"' ? JSON.parse(pair[2]) : pair[2].slice(1,-1);
      if (pair[1] === 'profile' && !section) profile = value;
      if (pair[1] === 'model_catalog_json') entries.set(section, value);
    }
  } catch (e) { if (e.code !== 'ENOENT') return []; }
  catalog = entries.get(profile) || entries.get('') || catalog;
  try {
    const file = path.resolve(home, catalog.replace(/^~\//, os.homedir() + '/'));
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const choices = [];
    for (const m of data.models || data) {
      if (typeof m?.slug !== 'string' || m.hidden || ['hide','hidden'].includes(m.visibility)) continue;
      const rank = families.indexOf(normalized(m.slug.split(/[/:]/).at(-1)));
      if (rank < 0 || choices.some(o => o.model === m.slug)) continue;
      const levels = Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels.map(l => l?.effort || l) : [];
      const effort = ['max','xhigh','high','medium','low','minimal','none'].find(v => levels.includes(v));
      choices.push({ model: m.slug, ...(effort ? { effort } : {}), rank });
    }
    return choices.sort((a,b) => a.rank - b.rank).map(({rank, ...option}) => option);
  } catch { return []; }
}
export async function worktree(cwd, name, mode = 'share') {
  const git = (...args) => promisify(execFile)('git', ['-C', cwd, ...args], { timeout: 60000 });
  const top = (await git('rev-parse', '--show-toplevel')).stdout.trim();
  const merge = (await git('rev-parse', '--git-path', 'MERGE_HEAD')).stdout.trim();
  if (fs.existsSync(path.resolve(cwd,merge)) || (await git('ls-files','--unmerged',':/')).stdout)
    throw Error('请先解决冲突并完成合并，再创建工作副本');
  const branch = 'swarm/' + name + '-' + randomUUID().slice(0, 8);
  const workspace = path.join(path.dirname(top), path.basename(top) + '-' + branch.replace('/', '-'));
  const head = (await git('rev-parse', 'HEAD')).stdout.trim();
  if (mode === 'branch') {
    await git('clone', '--no-local', '--no-checkout', '--', top, workspace);
    await git('-C', workspace, 'checkout', '-b', branch, head);
  } else await git('worktree', 'add', '-b', branch, workspace, head);
  // Overlay local files without changing the user's index or following a copied symlink.
  try {
    // Apply the staged delta only to the new index. An independent clone may lack its blobs.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'swarm-index-'));
    try {
      const patch = path.join(tmp,'staged.patch');
      await git('-C',top,'diff','--cached','--binary','--no-renames','--no-ext-diff','--no-textconv',
        '--src-prefix=a/','--dst-prefix=b/','--output='+patch,head,'--');
      if (fs.statSync(patch).size) await git('-C',workspace,'apply','--cached','--whitespace=nowarn',patch);
    } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
    const list = async args => (await promisify(execFile)('git', ['-C', top, ...args, '-z', '--'],
      { maxBuffer: 16 * 1024 * 1024, timeout: 15000 })).stdout.split('\0').filter(Boolean);
    const changed = await list(['diff', '--name-only', '--no-renames', head]);
    const untracked = await list(['ls-files', '--others', '--exclude-standard']);
    for (const file of [...changed, ...untracked]) {
      const src = path.join(top, file), dest = path.join(workspace, file);
      let parent = workspace, original = top;
      for (const part of file.split('/').slice(0, -1)) {
        original = path.join(original, part);
        parent = path.join(parent, part);
        if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink() ||
            fs.lstatSync(original, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('工作副本路径包含符号链接');
      }
      const info = fs.lstatSync(src, { throwIfNoEntry: false });
      if (info && !info.isFile() && !info.isSymbolicLink()) continue;
      if (fs.lstatSync(dest, { throwIfNoEntry: false })?.isDirectory()) throw Error('工作副本路径冲突 ' + file);
      fs.rmSync(dest, { force:true });
      if (!info) continue;
      fs.mkdirSync(path.dirname(dest), { recursive:true });
      if (info.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), dest);
      else fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
    }
  } catch (e) {
    throw Error('同步当前工作区失败，工作副本保留在 ' + workspace + ' (' + branch + ') ' + e.message);
  }
  return { workspace_mode: mode, workspace, branch };
}
export function claim(b, m, input, cwd) {
  const patch = typeof input === 'string' ? input : input?.command ?? input?.patch ?? input?.input ?? '';
  const files = [...String(patch).matchAll(/^\*\*\* (?:Update File|Add File|Delete File|Move to): (.+)$/gm)].map(v => v[1].trim());
  if (input?.file_path) files.push(input.file_path);
  const absolute = files.map(f => {
    const file = path.resolve(cwd || m.workspace || b.cwd, f);
    let base = file;
    while (!fs.existsSync(base) && path.dirname(base) !== base) base = path.dirname(base);
    try { return path.join(fs.realpathSync(base), path.relative(base, file)); } catch { return file; }
  });
  for (const file of absolute) {
    const owner = b.locks.get(file);
    if (owner && owner !== m.name) return '@' + owner + ' 本轮正在修改 ' + file + '，请先在留言板协调。';
  }
  if (m.wake_mode === 'working') for (const file of absolute) b.locks.set(file, m.name);
  return null;
}
