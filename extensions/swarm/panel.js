/// <reference path="../../types/codex-plus-extensions.d.ts" />
// Positions are in CSS pixels. A narrow panel grows vertically instead of shrinking labels.
function swarmGraphLayout(members, width) {
  const lead = members.find(m => m.name === 'coordinator');
  const workers = members.filter(m => m !== lead);
  const stacked = width < 358;
  const card = stacked ? Math.max(120,Math.min(190,width-64)) :
    Math.min(width < 520 ? 180 : 168,Math.floor((width-64)/2));
  const capacity = Math.max(1,Math.floor(width/(card+32)));
  const columns = stacked ? 1 : Math.min(capacity,width<700 && workers.length<=5 ? 2 : Infinity,Math.ceil(Math.sqrt(workers.length)) + (lead ? 1 : 0)) || 1;
  const gap = columns <= 1 ? 0 : Math.min(66,Math.floor((width-32-columns*card)/(columns-1)));
  const group = columns === 1 ? (lead ? [lead,...workers] : workers) : workers;
  const lanes = columns - (columns > 1 && lead ? 1 : 0);
  const rows = Math.max(1,Math.ceil(group.length/lanes));
  const height = rows*76+42;
  const pad = columns === 1 ? 29 : 16;
  const nodes = [];
  function add(member,col,row) {
    nodes.push({member,name:member.name,col,row,x:pad+card/2+col*(card+gap),y:66+row*76});
  }
  if (columns > 1 && lead) add(lead,0,(rows-1)/2);
  group.forEach((m,i) => add(m,columns-lanes+Math.floor(i/rows),i%rows));
  return {nodes,card,width:2*pad+columns*card+(columns-1)*gap,height};
}

function swarmGraphData(members,events,seq) {
  const known = new Set(members.map(m=>m.name));
  const pairs = new Map(), counts = new Map(), activePairs = new Set(), activeNodes = new Set();
  let current;
  for (const e of events) {
    if (e.seq > seq) break;
    current = e;
    if (e.seq===seq) {
      if (known.has(e.agent)) activeNodes.add(e.agent);
      for (const to of e.recipients) if (known.has(to)) activeNodes.add(to);
    }
    if (!known.has(e.agent)) continue;
    counts.set(e.agent,(counts.get(e.agent)||0)+1);
    for (const to of new Set(e.broadcast ? e.direct || [] : e.recipients)) {
      if (to === e.agent || !known.has(to)) continue;
      const key = e.agent+'→'+to;
      if (!pairs.has(key)) pairs.set(key,{from:e.agent,to,weight:0});
      pairs.get(key).weight++;
      if (e.seq === seq) { activePairs.add(key); activeNodes.add(to); }
    }
  }
  return {current,edges:[...pairs.values()],counts,activePairs,activeNodes};
}

function swarmGraphLink(a,b,card,reverse) {
  const moved = a.moved || b.moved;
  const dx = moved ? Math.abs(b.x-a.x) >= card ? Math.sign(b.x-a.x) : 0 : b.col-a.col;
  const dy = moved ? Math.sign(b.y-a.y) : b.row-a.row;
  const shift = reverse ? (dx || dy) > 0 ? -8 : 8 : 0;
  let x = a.x, y = a.y, u = b.x, v = b.y, c;
  if (Math.abs(dx) === 1) {
    x += Math.sign(dx)*card/2;
    u -= Math.sign(dx)*card/2;
    y += shift;
    v += shift;
    c = [(x+u)/2,y,(x+u)/2,v];
  } else if (!dx && Math.abs(dy) === 1) {
    x += shift;
    u += shift;
    y += Math.sign(dy)*26;
    v -= Math.sign(dy)*26;
    c = [x,(y+v)/2,u,(y+v)/2];
  } else if (!dx) {
    const side = dy > 0 ? -1 : 1;
    x += side*card/2;
    u += side*card/2;
    c = [x+side*20,y,u+side*20,v];
  } else {
    // Use the gap above or below the target row for links across intermediate columns.
    const side = (a.col < b.col ? dy : -dy) <= 0 ? -1 : 1;
    x += shift;
    u += shift;
    y += side*26;
    v += side*26;
    const lane = v + side*(b.row === 0 && side < 0 ? 34 : 16);
    c = [x,lane,u,lane];
  }
  const mx = (x + 3*c[0] + 3*c[2] + u)/8, my = (y + 3*c[1] + 3*c[3] + v)/8;
  return {x,y,u,v,mx,my,d:'M'+x+' '+y+' C'+c.join(' ')+' '+u+' '+v};
}

function swarmPanel(container, actions = {}) {
  const host = document.createElement('div');
  host.setAttribute('data-codex-plus-ext', 'swarm');
  host.style.cssText = 'height:100%;min-height:0;display:flex;flex-direction:column;flex:1;min-width:0';
  // 宿主给面板留出右边距后，右对齐的聊天框仍可能保留打开前的内联宽度。
  const layoutStyle = document.createElement('style');
  layoutStyle.id = 'codex-plus-ext-swarm-layout';
  layoutStyle.textContent = '[data-app-shell-main-pane] > [class~="@container/app-shell-main-content"] { max-width: 100%; }';
  container.append(layoutStyle, host);
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host {
      color-scheme: light dark;
      container-type: inline-size;
      --bg: light-dark(#ffffff, #171717);
      --ink: light-dark(#1f2328, #eeeeee);
      --muted: light-dark(#68707c, #9b9fa6);
      --faint: light-dark(#8b929d, #757a82);
      --surface: light-dark(#f7f7f8, #1e1e1e);
      --surface-2: light-dark(#f0f1f3, #272727);
      --surface-3: light-dark(#e9eaed, #303030);
      --line: light-dark(#e4e6ea, #313131);
      --line-strong: light-dark(#cfd3da, #474747);
      --accent: light-dark(#2563eb, #80adff);
      --accent-strong: light-dark(#1d4ed8, #a8c7ff);
      --accent-soft: light-dark(#edf4ff, #1b2a43);
      --success: light-dark(#13805f, #5ed2a7);
      --success-soft: light-dark(#eaf8f2, #173027);
      --warn: light-dark(#9a5a08, #f0bd75);
      --warn-soft: light-dark(#fff5e5, #352813);
      --danger: light-dark(#bf352b, #ff8f87);
      --danger-soft: light-dark(#fff0ee, #381c1a);
      --shadow: 0 1px 2px light-dark(rgba(20, 24, 31, .05), rgba(0, 0, 0, .25));
    }
    * { box-sizing: border-box; }
    :host {
      display: block;
      width: 100%;
      height: 100%;
      min-width: 0;
      color: var(--ink);
      background: var(--bg);
      font: 12.5px/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    button, input, select, textarea { font: inherit; color: inherit; }
    button { border: 0; background: none; padding: 0; cursor: pointer; }
    button:disabled { cursor: not-allowed; opacity: .46; }
    button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible, [tabindex]:focus-visible {
      outline: 2px solid var(--accent); outline-offset: 2px;
    }
    h2, h3, h4, p { margin: 0; }
    svg { display: block; }
    .shell { height: 100%; min-height: 0; display: flex; flex-direction: column; background: var(--bg); overflow: hidden; }
    .topbar { flex: none; display: flex; align-items: center; gap: 10px; padding: 11px 13px 9px; border-bottom: 1px solid var(--line); min-width: 0; }
    .brand { flex: none; width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; color: var(--ink); background: var(--surface); border: 1px solid var(--line); }
    .title-wrap { flex: 1; min-width: 0; }
    .title-text { min-width: 0; flex: 1; font-size: 13.5px; line-height: 1.3; font-weight: 680; letter-spacing: -.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .subtitle { margin-top: 2px; color: var(--muted); font-size: 10.8px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .btn { min-height: 28px; padding: 0 9px; border: 1px solid var(--line); border-radius: 7px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; background: var(--surface); color: var(--ink); font-size: 11.5px; font-weight: 560; line-height: 1; white-space: nowrap; transition: background .12s, border-color .12s, color .12s; box-shadow: var(--shadow); }
    .btn:hover:not(:disabled) { background: var(--surface-2); border-color: var(--line-strong); }
    .btn.sm { min-height: 25px; padding: 0 7px; font-size: 10.8px; border-radius: 6px; }
    .btn.primary { color: var(--bg); background: var(--ink); border-color: var(--ink); }
    .btn.primary:hover:not(:disabled) { color: var(--bg); background: var(--ink); opacity: .88; }
    .btn.accent { color: var(--accent-strong); background: var(--accent-soft); border-color: transparent; box-shadow: none; }
    .btn.accent:hover:not(:disabled) { background: var(--accent-soft); border-color: var(--accent); }
    .btn.danger { color: var(--danger); background: var(--danger-soft); border-color: transparent; box-shadow: none; }
    .btn.danger:hover:not(:disabled) { border-color: var(--danger); background: var(--danger-soft); }
    .btn.warn { color: var(--warn); background: var(--warn-soft); border-color: transparent; box-shadow: none; }
    .btn.ghost { background: transparent; box-shadow: none; border-color: transparent; color: var(--muted); }
    .btn.ghost:hover:not(:disabled) { color: var(--ink); background: var(--surface-2); border-color: transparent; }
    .btn.icon { width: 28px; padding: 0; }
    .toolbar, .map, .overview-list, .board-tools, .board-scroll, .composer {
      --canvas: light-dark(#f8f8f6, #272726);
      --card-bg: light-dark(#fff, #393936);
      --text: light-dark(#2f302d, #e7e6e3);
      --secondary: light-dark(#63635f, #bebcb6);
      --quiet: light-dark(#77766f, #a5a39d);
      --gold: light-dark(#aa8149, #cba876);
      --track: light-dark(#b4b3ab, #74736d);
      --selection: light-dark(#e7e6e1, #373735);
      color: var(--text);
      background: var(--canvas);
    }
    .toolbar { border-bottom:1px solid color-mix(in srgb,var(--text) 9%, transparent); flex: none; display: flex; align-items: center; gap: 7px; min-height: 29px; padding: 2px 3px 3px; font-size: 11.5px; }
    .toolbar .project { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: 201px; margin-right: 6px; }
    .toolbar .project svg { flex: none; }
    .toolbar .title-text { font-size: 12px; letter-spacing: 0; }
    .tabs, .team-actions { display: flex; gap: 2px; align-items: center; flex: none; }
    .team-actions { margin-left: auto; }
    .toolbar button { display: flex; align-items: center; justify-content: center; height: 24px; gap: 4px; white-space: nowrap; padding: 0 7px; border-radius: 6px; color: var(--secondary); }
    .toolbar button:hover:not(:disabled) { color: var(--text); background: color-mix(in srgb, var(--text) 7%, transparent); }
    .toolbar button[aria-selected=true], .toolbar button[aria-pressed=true] { background: var(--selection); color: var(--text); font-weight: 620; }
    .tab .count { color: var(--quiet); font-size: 10.5px; font-weight: 430; font-variant-numeric: tabular-nums; }
    .tab.unread .count { color: var(--gold); font-weight: 650; }
    .toolbar .members-link { padding: 0 2px 0 5px; gap: 7px; color: var(--quiet); }
    .members-link svg { transform: rotate(90deg); }
    .members-link[aria-pressed=true] svg { transform: rotate(-90deg); }
    .toolbar .danger { color: var(--danger); }
    .toolbar .warn { color: var(--warn); }
    .toolbar .done { color: var(--success); }
    @container (min-width: 358px) and (max-width: 665px) {
      .toolbar { display: grid; grid-template-columns: minmax(0,1fr) auto; row-gap: 2px; padding: 4px 7px; }
      .toolbar .project { grid-column: 1 / 3; grid-row: 1; max-width: none; margin-right: 100px; }
      .toolbar .members-link { grid-column: 2; grid-row: 1; justify-self: end; }
      .tabs { grid-row: 2; }
      .tabs .tab { flex: 1; }
      .toolbar button { padding-inline: 4px; }
      .team-actions { gap: 0; grid-row: 2; }
    }
    @container (max-width: 357px) {
      .toolbar { flex-wrap: wrap; row-gap: 1px; padding: 4px 7px; }
      .toolbar .project { max-width: none; flex-basis: 100%; margin-right: 0; }
      .toolbar .team-actions { flex: 1; justify-content: space-between; margin-right: auto; }
      .tabs { order: 3; width: 100%; }
      .tabs .tab { flex: 1; }
      .toolbar button { padding-inline: 4px; }
    }
    .notice-bar { flex: none; display: flex; align-items: flex-start; gap: 7px; padding: 7px 12px; border-bottom: 1px solid var(--line); background: var(--danger-soft); color: var(--danger); font-size: 11px; line-height: 1.45; }
    .notice-bar.warn { background: var(--warn-soft); color: var(--warn); }
    .notice-bar .grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .notice-bar button { flex: none; color: inherit; font-size: 15px; line-height: 1; padding: 1px 3px; }
    .body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; background: var(--bg); }
    .view-scroll { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 12px 12px 16px; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; }
    .board-scroll { flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 5px 12px 12px; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: var(--line-strong) transparent; }
    .inner { width: 100%; max-width: 640px; margin: 0 auto; min-width: 0; }
    ::-webkit-scrollbar { width: 8px; height: 8px; }
    ::-webkit-scrollbar-thumb { background: var(--line-strong); border: 2px solid transparent; background-clip: padding-box; border-radius: 99px; }
    ::-webkit-scrollbar-track { background: transparent; }
    .card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 11px; min-width: 0; }
    .section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 14px 2px 7px; }
    .section-title { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .section-title h3 { font-size: 12.5px; line-height: 1.3; font-weight: 660; letter-spacing: -.005em; }
    .section-count { color: var(--muted); font-size: 10.8px; font-variant-numeric: tabular-nums; }
    .muted { color: var(--muted); }
    .faint { color: var(--faint); }
    .issue { color: var(--danger); }
    .strong { font-weight: 650; }
    .grow { flex: 1; min-width: 0; }
    .wrap { overflow-wrap: anywhere; word-break: break-word; }
    input, select, textarea { width: 100%; min-width: 0; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--ink); padding: 6px 8px; line-height: 1.4; transition: border-color .12s, box-shadow .12s, background .12s; }
    input, select { height: 31px; }
    textarea { resize: vertical; min-height: 56px; line-height: 1.55; }
    input::placeholder, textarea::placeholder { color: var(--faint); opacity: .9; }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
    input:disabled, select:disabled, textarea:disabled { opacity: .58; cursor: not-allowed; }
    .field { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .field > span, .field-label { font-size: 10.4px; line-height: 1.3; font-weight: 560; color: var(--muted); }
    .field input, .field select, .field textarea, .card input, .card select, .card textarea, .roster-card input, .roster-card select, .roster-card textarea, .member-card input, .member-card select, .member-card textarea, .add-card input, .add-card select, .add-card textarea { background: var(--bg); }
    .grid-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px; min-width: 0; }
    .search-wrap { position: relative; flex: 1; min-width: 0; }
    .search-wrap svg { position: absolute; left: 8px; top: 50%; transform: translateY(-50%); color: var(--faint); pointer-events: none; }
    .search-wrap input { padding-left: 27px; }
    .segmented { display: inline-flex; align-items: center; padding: 2px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); min-width: 0; }
    .segmented button { min-height: 24px; padding: 0 8px; border-radius: 6px; color: var(--muted); font-size: 10.8px; font-weight: 560; white-space: nowrap; }
    .segmented button:hover { color: var(--ink); }
    .segmented button.active { color: var(--ink); background: var(--bg); box-shadow: var(--shadow); }
    .switch { position: relative; display: inline-flex; align-items: center; gap: 5px; color: var(--muted); font-size: 10.8px; white-space: nowrap; cursor: pointer; user-select: none; }
    .switch input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; margin: 0; padding: 0; cursor: pointer; z-index: 1; }
    .switch-track { width: 28px; height: 16px; border-radius: 999px; background: var(--line-strong); padding: 2px; transition: background .12s; flex: none; }
    .switch-thumb { width: 12px; height: 12px; border-radius: 50%; background: var(--bg); box-shadow: 0 1px 2px rgba(0,0,0,.18); transition: transform .12s; }
    .switch input:checked + .switch-track { background: var(--accent); }
    .switch input:checked + .switch-track .switch-thumb { transform: translateX(12px); }
    .switch input:focus-visible + .switch-track { outline: 2px solid var(--accent); outline-offset: 2px; }
    .tag { display: inline-flex; align-items: center; height: 18px; padding: 0 5px; border-radius: 5px; background: var(--surface-2); color: var(--muted); font-size: 9.8px; font-weight: 600; white-space: nowrap; }
    .tag.accent { color: var(--accent-strong); background: var(--accent-soft); }
    .tag.success { color: var(--success); background: var(--success-soft); }
    .tag.warn { color: var(--warn); background: var(--warn-soft); }
    .tag.danger { color: var(--danger); background: var(--danger-soft); }
    .empty-card { margin: 24px auto; max-width: 360px; padding: 20px 18px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); text-align: center; }
    .empty-card .empty-icon { width: 36px; height: 36px; margin: 0 auto 10px; display: grid; place-items: center; border-radius: 10px; color: var(--accent-strong); background: var(--accent-soft); }
    .empty-card h2 { font-size: 14px; margin-bottom: 6px; }
    .empty-card p { color: var(--muted); font-size: 12px; line-height: 1.6; }
    .empty-card code { display: block; margin: 11px 0 8px; padding: 9px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink); font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; text-align: left; overflow-wrap: anywhere; }
    .overview-hero { padding: 12px; }
    .hero-top { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
    .hero-copy { flex: 1; min-width: 0; }
    .eyebrow { color: var(--muted); font-size: 10.4px; font-weight: 620; letter-spacing: .04em; text-transform: uppercase; }
    .hero-title { margin-top: 2px; font-size: 15px; line-height: 1.35; font-weight: 680; letter-spacing: -.012em; }
    .hero-sub { margin-top: 3px; color: var(--muted); font-size: 11px; line-height: 1.45; overflow-wrap: anywhere; }
    .metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 7px; margin-top: 11px; }
    .metric { min-width: 0; padding: 7px 8px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); }
    .metric-value { font-size: 15px; line-height: 1.1; font-weight: 680; font-variant-numeric: tabular-nums; }
    .metric-label { margin-top: 3px; color: var(--muted); font-size: 9.9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .progress { height: 5px; margin-top: 10px; border-radius: 999px; background: var(--surface-2); overflow: hidden; }
    .progress > span { display: block; height: 100%; border-radius: inherit; background: var(--accent); transition: width .18s; }
    .narrator { margin-top: 9px; padding: 10px 11px; border: 1px solid var(--line); border-left: 3px solid var(--accent); border-radius: 10px; background: var(--surface); }
    .narrator-head { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 10.5px; margin-bottom: 4px; }
    .narrator p { font-size: 12.2px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
    .error-box { margin-top: 9px; padding: 9px 10px; border-radius: 9px; background: var(--danger-soft); color: var(--danger); font-size: 11px; line-height: 1.5; }
    .error-box div + div { margin-top: 3px; }
    .task-list { display: flex; flex-direction: column; gap: 7px; }
    .task-card { padding: 10px 11px; border: 1px solid var(--line); border-radius: 11px; background: var(--surface); min-width: 0; }
    .task-head { display: flex; align-items: center; gap: 7px; min-width: 0; }
    .task-status-icon { width: 20px; height: 20px; border-radius: 6px; display: grid; place-items: center; flex: none; background: var(--surface-2); color: var(--muted); }
    .task-status-icon.working { color: var(--accent-strong); background: var(--accent-soft); }
    .task-status-icon.blocked { color: var(--danger); background: var(--danger-soft); }
    .task-status-icon.done { color: var(--success); background: var(--success-soft); }
    .task-status-icon.waiting { color: var(--warn); background: var(--warn-soft); }
    .task-name { min-width: 0; flex: 1; font-size: 12.3px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .task-seq { color: var(--faint); font-size: 10px; font-variant-numeric: tabular-nums; flex: none; }
    .task-brief { position: relative; margin: 7px 0 0 27px; color: var(--muted); font-size: 11.7px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
    .task-brief.collapsed { max-height: 6.4em; overflow: hidden; }
    .task-brief.collapsed::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 1.8em; background: linear-gradient(transparent, var(--surface)); pointer-events: none; }
    .text-toggle { margin: 4px 0 0 27px; color: var(--accent-strong); font-size: 10.5px; font-weight: 560; }
    .activity-card { display: flex; flex-direction: column; }
    .activity-row { display: flex; align-items: flex-start; gap: 8px; padding: 8px 0; border-top: 1px solid var(--line); min-width: 0; }
    .activity-row:first-child { border-top: 0; padding-top: 0; }
    .activity-row:last-child { padding-bottom: 0; }
    .activity-dot { width: 7px; height: 7px; margin-top: 5px; border-radius: 50%; background: var(--line-strong); flex: none; }
    .activity-dot.working { background: var(--accent); }
    .activity-dot.attention { background: var(--warn); }
    .activity-copy { flex: 1; min-width: 0; }
    .activity-title { display: flex; gap: 5px; align-items: center; font-size: 11.5px; font-weight: 620; }
    .activity-text { margin-top: 2px; color: var(--muted); font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
    .board-tools { flex:none; padding:9px 12px 8px; border-bottom:1px solid var(--selection); }
    .board-tools-inner { width: 100%; max-width: 640px; margin: 0 auto; display: flex; flex-direction: column; gap: 7px; }
    .board-search-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .board-filters { display: grid; grid-template-columns: auto minmax(100px, 1.15fr) minmax(84px, .85fr); align-items: center; gap: 7px; min-width: 0; }
    .board-filters select { height: 29px; padding: 4px 7px; font-size: 11px; }
    .history-btn { width: 100%; min-height: 30px; margin: 3px 0 7px; border: 1px dashed var(--line-strong); border-radius: 8px; display: flex; align-items: center; justify-content: center; gap: 5px; color: var(--muted); font-size: 11px; background: transparent; }
    .history-btn:hover:not(:disabled) { color: var(--ink); background: var(--surface); }
    .unread-divider { display: flex; align-items: center; gap: 8px; margin: 7px 0 3px; color: var(--accent-strong); font-size: 10.2px; font-weight: 650; }
    .unread-divider::before, .unread-divider::after { content: ""; flex: 1; height: 1px; background: var(--accent); opacity: .3; }
    .post { padding: 10px 1px 11px; border-bottom: 1px solid var(--line); min-width: 0; }
    .post:last-child { border-bottom: 0; }
    .post-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .avatar { width: 23px; height: 23px; border-radius: 7px; display: grid; place-items: center; flex: none; background: var(--surface-2); color: var(--muted); font-size: 9.5px; font-weight: 700; text-transform: uppercase; }
    .avatar.user { color: var(--accent-strong); background: var(--accent-soft); }
    .post-agent { font-size: 12px; font-weight: 650; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .post-time { margin-left: auto; color: var(--faint); font-size: 10px; font-variant-numeric: tabular-nums; white-space: nowrap; flex: none; }
    .post-recipients { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0 0 29px; min-width: 0; }
    .recipient { display: inline-flex; align-items: center; max-width: 100%; padding: 1px 5px; border-radius: 5px; color: var(--accent-strong); background: var(--accent-soft); font-size: 9.8px; font-weight: 580; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .recipient.all { color: var(--warn); background: var(--warn-soft); }
    .post-body { position: relative; margin: 5px 0 0 29px; font-size: 12.3px; line-height: 1.68; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
    .post-body.collapsed { max-height: 5.4em; overflow: hidden; }
    .post-body.collapsed::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 2.2em; background: linear-gradient(transparent, var(--bg)); pointer-events: none; }
    .mention { color: var(--accent-strong); font-weight: 620; background: var(--accent-soft); border-radius: 4px; padding: 0 2px; }
    .post-toggle { margin: 4px 0 0 29px; color: var(--accent-strong); font-size: 10.5px; font-weight: 560; }
    .composer { flex:none; border-top:1px solid var(--selection); padding:8px 12px 10px; }
    .composer .btn.primary { background:light-dark(#8a632e,#e9bd7d); color:light-dark(#fff,#26211c); }
    .board-tools .segmented button.active,.post .tag.accent { color:var(--gold); background:color-mix(in srgb,var(--gold) 13%,transparent); }
    .board-tools .switch input:checked + .switch-track { background:var(--gold); }
    .composer-inner { width: 100%; max-width: 640px; margin: 0 auto; }
    .composer-row { display: flex; align-items: flex-end; gap: 7px; min-width: 0; }
    .composer textarea { min-height: 38px; max-height: 112px; padding: 8px 9px; resize: vertical; background: var(--surface); }
    .composer-hint { margin-top: 4px; color: var(--faint); font-size: 9.8px; line-height: 1.3; }
    .members-toolbar { display: flex; align-items: center; gap: 7px; margin-bottom: 10px; min-width: 0; }
    .group-head { display: flex; align-items: center; gap: 6px; margin: 13px 2px 7px; }
    .group-head:first-of-type { margin-top: 4px; }
    .group-head h3 { font-size: 11.5px; font-weight: 660; }
    .group-head .line { flex: 1; height: 1px; background: var(--line); }
    .member-list { display: flex; flex-direction: column; gap: 8px; }
    .member-card { padding: 10px 11px; border: 1px solid var(--line); border-radius: 12px; background: var(--surface); min-width: 0; }
    .member-card.retired { opacity: .78; }
    .member-main { display: flex; align-items: flex-start; gap: 9px; min-width: 0; }
    .member-avatar { position: relative; width: 31px; height: 31px; border-radius: 9px; display: grid; place-items: center; flex: none; background: var(--surface-2); color: var(--muted); font-size: 10.5px; font-weight: 700; text-transform: uppercase; }
    .member-avatar .state-dot { position: absolute; right: -2px; bottom: -2px; width: 9px; height: 9px; border-radius: 50%; border: 2px solid var(--surface); background: var(--faint); }
    .member-avatar .state-dot.working { background: var(--accent); }
    .member-avatar .state-dot.blocked { background: var(--warn); }
    .member-avatar .state-dot.killed { background: var(--faint); }
    .member-copy { flex: 1; min-width: 0; }
    .member-name-row { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
    .member-name { font-size: 12.5px; font-weight: 670; line-height: 1.3; overflow-wrap: anywhere; }
    .member-sub { margin-top: 2px; color: var(--muted); font-size: 10.6px; line-height: 1.4; overflow-wrap: anywhere; }
    .activity-line { display: flex; align-items: flex-start; gap: 5px; margin-top: 6px; font-size: 11px; line-height: 1.45; color: var(--ink); overflow-wrap: anywhere; }
    .activity-line .mini-dot { width: 6px; height: 6px; margin-top: 4px; border-radius: 50%; background: var(--accent); flex: none; }
    .attention { display: flex; align-items: flex-start; gap: 5px; margin-top: 6px; padding: 5px 7px; border-radius: 7px; background: var(--warn-soft); color: var(--warn); font-size: 10.7px; line-height: 1.4; overflow-wrap: anywhere; }
    .last-post { margin-top: 5px; padding-left: 7px; border-left: 2px solid var(--line-strong); color: var(--muted); font-size: 10.7px; line-height: 1.45; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .meta-line { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 6px; color: var(--muted); font-size: 10px; min-width: 0; }
    .meta-chip { max-width: 100%; padding: 1px 5px; border-radius: 5px; background: var(--surface-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .failure-line { margin-top: 5px; color: var(--danger); font-size: 10.6px; line-height: 1.45; overflow-wrap: anywhere; }
    .member-actions { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--line); }
    .inline-panel { margin-top: 8px; padding: 8px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); }
    .inline-panel .field + .field { margin-top: 6px; }
    .inline-actions { display: flex; align-items: center; justify-content: flex-end; gap: 5px; margin-top: 6px; }
    .confirm-box { margin-top: 8px; padding: 8px; border: 1px solid color-mix(in srgb, var(--danger) 30%, var(--line)); border-radius: 9px; background: var(--danger-soft); color: var(--danger); font-size: 10.8px; line-height: 1.5; }
    .confirm-box .inline-actions { margin-top: 7px; }
    .add-card, .roster-card, .support-card, .feedback-card { border: 1px solid var(--line); border-radius: 11px; background: var(--surface); padding: 10px; min-width: 0; }
    .add-card + .add-card, .roster-card + .roster-card { margin-top: 8px; }
    .roster-card textarea { min-height: 46px; }
    .form-head { display: flex; align-items: center; gap: 6px; margin-bottom: 7px; min-width: 0; }
    .form-index { width: 20px; height: 20px; border-radius: 6px; display: grid; place-items: center; flex: none; background: var(--surface-2); color: var(--muted); font-size: 10px; font-weight: 680; }
    .form-title { flex: 1; min-width: 0; font-size: 11.8px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .form-grid { display: flex; flex-direction: column; gap: 7px; }
    .form-hint { margin-top: 5px; color: var(--faint); font-size: 10px; line-height: 1.4; }
    .form-error { margin-top: 7px; color: var(--danger); font-size: 10.5px; line-height: 1.45; }
    .add-footer { display: flex; align-items: center; justify-content: space-between; gap: 7px; margin-top: 9px; }
    .review-banner { padding: 11px; border: 1px solid color-mix(in srgb, var(--accent) 25%, var(--line)); border-radius: 11px; background: var(--accent-soft); min-width: 0; }
    .review-banner-head { display: flex; align-items: flex-start; gap: 8px; }
    .review-banner-icon { width: 26px; height: 26px; border-radius: 8px; display: grid; place-items: center; flex: none; color: var(--accent-strong); background: var(--bg); }
    .review-banner h3 { font-size: 12.8px; font-weight: 680; }
    .review-banner p { margin-top: 2px; color: var(--muted); font-size: 10.8px; line-height: 1.5; }
    .review-foot { flex: none; display: flex; align-items: center; gap: 8px; padding: 9px 12px 11px; border-top: 1px solid var(--line); background: var(--bg); }
    .review-foot-inner { width: 100%; max-width: 640px; margin: 0 auto; display: flex; align-items: center; gap: 8px; min-width: 0; }
    .review-foot-copy { flex: 1; min-width: 0; color: var(--muted); font-size: 10.6px; line-height: 1.35; }
    .support-stack { display: flex; flex-direction: column; gap: 7px; }
    .support-card { display: flex; align-items: flex-start; gap: 8px; }
    .support-card input[type="checkbox"] { width: 16px; height: 16px; margin: 1px 0 0; padding: 0; flex: none; accent-color: var(--accent); }
    .support-copy { flex: 1; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) 154px; column-gap: 8px; align-items: center; }
    .support-title, .support-desc { grid-column: 1; }
    .support-title { display: flex; align-items: center; gap: 5px; font-size: 11.8px; font-weight: 650; }
    .support-desc { margin-top: 2px; color: var(--muted); font-size: 10.4px; line-height: 1.45; }
    .support-model { grid-column: 2; grid-row: 1 / span 2; margin-top: 0; }
    .feedback-card { margin-top: 13px; }
    .feedback-card textarea { min-height: 60px; }
    .overview-list .inner { padding:0 4px; }
    .summary-row,.summary-open,.person-filter,.ribbon { display:flex; align-items:center; gap:6px; }
    .summary-open { flex:1; padding:10px 4px; min-width:0; text-align:left; gap:11px; }
    .summary-row { border-radius:9px; }
    .summary-row:hover,.summary-menu:hover { background:var(--selection); }
    .summary-menu { height:27px; width:27px; border-radius:6px; font-size:17px; color:var(--secondary); }
    .summary-name,.summary-model { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .summary-name { font-size:12.6px; font-weight:600; }
    .summary-model,.overview-more summary { font-size:11.5px; color:var(--secondary); margin-top:4px; }
    .overview-more summary { cursor:pointer; padding:9px 3px; border-top:1px solid var(--line); }
    .summary-tag,.person-filter[aria-pressed=true] { background:color-mix(in srgb,var(--gold) 14%,transparent); }
    .summary-tag { color:var(--gold); border-radius:12px; padding:2px 6px; font-size:10px; flex:none; }
    .line-state { color:var(--gold); }
    .summary-row.blocked .line-state { color:var(--danger); }
    .ribbon { overflow:auto; scrollbar-width:none; padding:2px; }
    .person-filter { flex:none; font-size:11.5px; background:var(--card-bg); border:1px solid var(--selection); padding:5px 10px; border-radius:19px; }
    .person-filter[aria-pressed=true],.person-filter:hover { border-color:var(--gold); }
    .board-tools .board-filters { display:flex; justify-content:space-between; }
    .board-tools .board-filters select { max-width:110px; width:auto; min-width:0; }
    @container (max-width:375px) { .board-tools .segmented button { padding-inline:4px; } }
    .board-scroll .post { border:1px solid var(--selection); border-radius:9px; padding:9px 11px; margin:6px 0; background:var(--card-bg); }
    .board-scroll .post.brief { background:color-mix(in srgb,var(--bg) 38%,var(--canvas)); }
    .board-scroll .post.done { border-color:color-mix(in srgb,var(--success) 42%,var(--canvas)); background:color-mix(in srgb,var(--success) 5%,var(--canvas)); }
    .post .post-body,.post .post-toggle { margin-left:0; }
    .post .post-recipients { margin:5px 0 0; }
    .post .post-agent { color:light-dark(color-mix(in srgb,var(--author) 66%,#111),color-mix(in srgb,var(--author) 84%,white)); }
    .post-number { font-size:11px; color:var(--quiet); }
    .board-scroll .recipient,.board-scroll .mention { color:var(--gold); background:color-mix(in srgb,var(--gold) 11%,transparent); }
    .map { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .map-window { position:relative; flex:1; min-height:0; overflow:hidden; }
    .map-scroll { position:absolute; inset:0; overflow:clip; touch-action:none; user-select:none; cursor:grab;
      background-image: radial-gradient(circle, light-dark(#d9d9d2,#3c3c39) .9px, transparent 1.3px); }
    .map-plane { position:absolute; transform-origin:0 0; isolation:isolate; }
    .map-plane > svg { position:absolute; inset:0; overflow:visible; pointer-events:none; }
    .graph-edge { fill:none; stroke:var(--track); stroke-width:1.25; stroke-linecap:round; pointer-events:stroke; }
    .wire rect { fill:var(--card-bg); stroke:var(--track); }
    .wire text { font:600 10px/1 system-ui; fill:var(--secondary); text-anchor:middle; dominant-baseline:central; }
    .wire.lit .graph-edge,.wire:hover .graph-edge,.wire.active .graph-edge { stroke:var(--gold); stroke-width:1.9; }
    .wire.lit rect { stroke:var(--gold); }
    .wire.lit text { fill:var(--gold); }
    .map-plane.inspect .wire:not(.lit) { opacity:.21; }
    .ports { z-index:1; }
    .port { fill:var(--canvas); stroke:var(--track); stroke-width:1.2; }
    .map-scroll.moving,.moving .node { cursor:grabbing; }
    .zoom { position:absolute; right:9px; bottom:8px; display:flex; gap:1px; align-items:center; background:color-mix(in srgb,var(--canvas) 90%, transparent); border-radius:7px; box-shadow:0 0 0 1px color-mix(in srgb,var(--track) 23%,transparent); }
    .zoom button { min-width:25px; height:25px; padding:0 4px; border-radius:6px; color:var(--secondary); display:grid; place-items:center; font-size:15px; }
    .zoom button:hover { color:var(--text); background:var(--selection); }
    .zoom .percent { font:11px/1 system-ui; min-width:42px; font-variant-numeric:tabular-nums; }
    .node { position: absolute; display: flex; flex-direction: column; justify-content: center; gap: 3px; padding: 0 10px; height: 52px;
      color: var(--text); background: var(--card-bg); text-align: left; border: 1px solid color-mix(in srgb, var(--track) 70%, transparent);
      border-radius: 11px; box-shadow: 0 2px 6px #0000000b; }
    .node.current { background:color-mix(in srgb,var(--text) 6%,var(--card-bg)); }
    .node.working:not(.attention) { border-color:color-mix(in srgb,var(--gold) 52%,var(--card-bg)); box-shadow:0 2px 15px #d3ae7620; }
    .shine { position:absolute; inset:-1px; pointer-events:none; overflow:visible; }
    .shine rect { fill:none; stroke:var(--gold); stroke-width:1.6; stroke-linecap:round; stroke-dasharray:13 87; animation:swarm-sweep 3.2s linear infinite; filter:drop-shadow(0 0 2px var(--gold)); }
    .shine rect+rect { stroke:light-dark(#80531f,#fff5df); stroke-dasharray:4 96; }
    @keyframes swarm-sweep { to { stroke-dashoffset:-100; } }
    .node.raised { z-index:2; }
    .graph-edge.broadcast { stroke-dasharray:4 5; }
    .node.done { border-color:color-mix(in srgb,var(--success) 43%, var(--line)); }
    .node.done .node-state,.summary-row.done .line-state { color:light-dark(#407740,#a1ca8e); }
    .node:hover, .node.selected { border-color: var(--gold); box-shadow: 0 0 0 2px #daba812f; }
    .node.killed { opacity: .63; border-style: dashed; }
    .node.blocked { border-color: var(--danger); }
    .node.attention { border-color: var(--warn); }
    .node-line { display: flex; align-items: center; gap: 5px; width: 100%; font: 600 11.5px/15px Arial, "PingFang SC", sans-serif; }
    .node-line svg { flex: none; }
    .node-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .node-meta { color: var(--secondary); font-size: 11px; line-height: 14px; font-weight: 400; gap: 4px; }
    .node-notes { color: var(--quiet); font-size: 10px; white-space: nowrap; }
    .node-state { color: var(--quiet); font-weight: 450; font-size: 10px; }
    .node.blocked .node-state { color: var(--danger); }
    .node.attention .node-state { color: var(--warn); }
    .pixels { flex: none; width: 3px; height: 3px; margin: 0 8px 8px 0; color: var(--gold); background: currentColor;
      box-shadow: 4px 0 #ba995e77, 8px 4px #ba995e66, 8px 8px currentColor, 0 8px #ba995e88; }
    .graph-event { margin:4px 0; min-height:19px; }
    .node .pixels { animation:swarm-pixels 1.6s steps(4) infinite; }
    @keyframes swarm-pixels { to { transform:rotate(360deg); } }
    .pixels { transform-origin:5.5px 5.5px; }
    .map .graph-controls { color:var(--text); background:var(--canvas); border-color:color-mix(in srgb,var(--track) 30%,transparent); --accent:var(--gold); --accent-strong:var(--gold); --accent-soft:var(--selection); --muted:var(--secondary); --faint:var(--quiet); }

    .graph-controls { flex: none; max-height: 65%; overflow: auto; border-top: 1px solid var(--line); background: var(--bg); color: var(--ink); padding: 8px 12px; }
    .graph-controls[hidden] { display: none; }
    .graph-controls > div, .graph-controls > input { display: flex; max-width: 620px; margin-inline: auto; }
    .graph-controls > .graph-buttons { display: grid; }
    .event-meta { display:flex; flex-wrap:wrap; gap:2px 9px; width:100%; font-size:11.5px; }
    .event-route,.event-summary { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; max-width:100%; }
    .event-route { color:var(--text); font-variant-numeric:tabular-nums; }
    .event-summary { flex:1 1 132px; color:var(--secondary); }
    .graph-controls .timeline-range { appearance:none; }
    .timeline-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 7px; }
    .timeline-head strong { font-size: 11.5px; font-weight: 650; }
    .timeline-label { color: var(--muted); font-size: 10px; font-variant-numeric: tabular-nums; }
    .timeline-range { --progress: 100%; height: 18px; padding: 0; border: 0; background: transparent; box-shadow: none; accent-color: var(--accent); cursor: pointer; }
    .timeline-range:focus { box-shadow: none; }
    .timeline-range::-webkit-slider-runnable-track { height: 4px; border-radius: 999px; background: linear-gradient(to right, var(--accent) var(--progress), var(--line-strong) var(--progress)); }
    .timeline-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 14px; height: 14px; margin-top: -5px; border-radius: 50%; border: 2px solid var(--bg); background: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .timeline-range:disabled { opacity: .45; }
    .timeline-ends { display: flex; justify-content: space-between; color: var(--faint); font-size: 9.4px; font-variant-numeric: tabular-nums; }
    .graph-buttons { display: grid; grid-template-columns: auto 1fr 1fr 1fr 1fr; gap: 4px; margin-top: 6px; }
    .graph-buttons .btn { min-width: 0; padding: 0 5px; font-size: 10.5px; }
    .graph-buttons .btn.active { color: var(--accent-strong); border-color: var(--accent); background: var(--accent-soft); }
    @container (max-width: 380px) {
      .topbar { padding-left: 10px; padding-right: 10px; gap: 8px; }
      .brand { width: 28px; height: 28px; }
      .btn { padding-left: 7px; padding-right: 7px; }
      .view-scroll, .board-scroll { padding-left: 9px; padding-right: 9px; }
      .board-tools, .composer, .review-foot { padding-left: 9px; padding-right: 9px; }
      .board-filters { grid-template-columns: minmax(0, 1fr) minmax(0, .8fr); }
      .board-filters .segmented { grid-column: 1 / -1; justify-self: start; }
      .metrics { gap: 5px; }
      .metric { padding-left: 6px; padding-right: 6px; }
      .post-body, .post-recipients, .post-toggle { margin-left: 0; }
      .grid-2 { grid-template-columns: minmax(0, 1fr); }
      .support-copy { display: block; }
      .support-model { margin-top: 6px; }
      .member-actions .btn { flex: 1 1 auto; }
      .graph-buttons .btn { padding-inline:2px; gap:1px; }
      .graph-buttons .btn:not(:first-child) svg { display:none; }
    }
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { animation: none !important; transition: none !important; scroll-behavior: auto !important; }
    }
  `;
  root.append(style);

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const WORKSPACE_OPTIONS = [
    { value: 'inherit', label: '共用当前目录' },
    { value: 'share', label: 'Git 工作副本 · 含本地改动' },
    { value: 'branch', label: '独立分支克隆' },
  ];
  const SUPPORT_DEFS = {
    monitor: { name: 'monitor', role: '监工', label: '监工', brief: '全员待命时检查是否停滞' },
    narrator: { name: 'narrator', role: '解说员', label: '解说员', brief: '根据留言更新总览' },
  };
  const TASK_META = {
    working: { label: '进行中', cls: 'working', icon: 'working' },
    waiting: { label: '等待', cls: 'waiting', icon: 'clock' },
    blocked: { label: '受阻', cls: 'blocked', icon: 'alert' },
    done: { label: '完成', cls: 'done', icon: 'check' },
    stopped: { label: '已停止', cls: 'stopped', icon: 'pause' },
    killed: { label: '已结束', cls: 'killed', icon: 'x' },
  };
  const ICON_PARTS = {
    logo: [
      ['circle', { cx: 12, cy: 5, r: 2.5 }],
      ['circle', { cx: 5, cy: 18, r: 2.5 }],
      ['circle', { cx: 19, cy: 18, r: 2.5 }],
      ['path', { d: 'M10.8 7.2 6.3 15.7M13.2 7.2l4.5 8.5M7.5 18h9' }],
    ],
    overview: [
      ['rect', { x: 4, y: 4, width: 6.5, height: 6.5, rx: 1.5 }],
      ['rect', { x: 13.5, y: 4, width: 6.5, height: 6.5, rx: 1.5 }],
      ['rect', { x: 4, y: 13.5, width: 6.5, height: 6.5, rx: 1.5 }],
      ['rect', { x: 13.5, y: 13.5, width: 6.5, height: 6.5, rx: 1.5 }],
    ],
    board: [
      ['path', { d: 'M5 6.5h14M5 12h10M5 17.5h7' }],
      ['circle', { cx: 18, cy: 17.5, r: 1.3 }],
    ],
    members: [
      ['circle', { cx: 9, cy: 8, r: 3 }],
      ['path', { d: 'M3.5 19c.4-3.2 2.2-5 5.5-5s5.1 1.8 5.5 5' }],
      ['circle', { cx: 17, cy: 9.5, r: 2.2 }],
      ['path', { d: 'M15.7 14.4c2.7-.3 4.3 1.1 4.8 3.6' }],
    ],
    graph: [
      ['circle', { cx: 12, cy: 5.5, r: 2.2 }],
      ['circle', { cx: 5.5, cy: 18, r: 2.2 }],
      ['circle', { cx: 18.5, cy: 18, r: 2.2 }],
      ['path', { d: 'm10.5 7.2-3.5 8.6m6.5-8.6 3.5 8.6M7.7 18h8.6' }],
    ],
    search: [
      ['circle', { cx: 10.5, cy: 10.5, r: 5.5 }],
      ['path', { d: 'm15 15 4.5 4.5' }],
    ],
    pause: [['path', { d: 'M8 5v14M16 5v14' }]],
    play: [['path', { d: 'm8 5 11 7-11 7z' }]],
    prev: [['path', { d: 'm14 6-6 6 6 6' }]],
    next: [['path', { d: 'm10 6 6 6-6 6' }]],
    radio: [
      ['circle', { cx: 12, cy: 12, r: 2 }],
      ['path', { d: 'M8.2 8.2a5.4 5.4 0 0 0 0 7.6M15.8 8.2a5.4 5.4 0 0 1 0 7.6M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13' }],
    ],
    plus: [['path', { d: 'M12 5v14M5 12h14' }]],
    open: [
      ['path', { d: 'M13 5h6v6M19 5l-8 8' }],
      ['path', { d: 'M10 6H6.5A1.5 1.5 0 0 0 5 7.5v10A1.5 1.5 0 0 0 6.5 19h10a1.5 1.5 0 0 0 1.5-1.5V14' }],
    ],
    model: [
      ['path', { d: 'M6 7h12M6 12h12M6 17h7' }],
      ['circle', { cx: 17.5, cy: 17, r: 2.2 }],
    ],
    chat: [['path', { d: 'M5 6.5h14v9H9l-4 3z' }]],
    kill: [
      ['circle', { cx: 12, cy: 12, r: 7.5 }],
      ['path', { d: 'm9 9 6 6m0-6-6 6' }],
    ],
    send: [['path', { d: 'm4 5 16 7-16 7 3-7z' }], ['path', { d: 'M7 12h6' }]],
    check: [['path', { d: 'm5.5 12.5 4 4 9-9' }]],
    alert: [
      ['path', { d: 'M12 4.5 20 19H4z' }],
      ['path', { d: 'M12 9v4.5M12 16.5v.2' }],
    ],
    clock: [
      ['circle', { cx: 12, cy: 12, r: 8 }],
      ['path', { d: 'M12 7.5V12l3 2' }],
    ],
    working: [['circle', { cx: 12, cy: 12, r: 3 }], ['path', { d: 'M12 3v3M12 18v3M3 12h3M18 12h3' }]],
    x: [['path', { d: 'm7 7 10 10m0-10L7 17' }]],
    refresh: [['path', { d: 'M19 8a8 8 0 1 0 .5 6M19 4v4h-4' }]],
    shield: [['path', { d: 'm12 4 7 3v5c0 4-2.7 6.8-7 8-4.3-1.2-7-4-7-8V7z' }], ['path', { d: 'm9 12 2 2 4-4' }]],
    info: [['circle', { cx: 12, cy: 12, r: 8 }], ['path', { d: 'M12 11v5M12 8v.2' }]],
    trash: [['path', { d: 'M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12' }]],
    external: [['path', { d: 'M13 5h6v6M19 5l-8 8M10 6H6.5A1.5 1.5 0 0 0 5 7.5v10A1.5 1.5 0 0 0 6.5 19h10a1.5 1.5 0 0 0 1.5-1.5V14' }]],
    chevron: [['path', { d: 'm8 10 4 4 4-4' }]],
  };

  let lastData = null;
  let lastError = '';
  let currentId = null;
  let ui = null;
  let graphRt = null;
  let lastView;
  let playTimer = null;
  let idSeq = 0;
  let disposed = false;
  let state = freshState();

  function freshState() {
    return {
      tab: 'graph',
      tabScroll: { overview: 0, members: 0, graph: 0 },
      board: { query: '', kind: 'all', member: 'all', direction: 'any', follow: true, loadingOlder: false, scrollTop: 0 },
      members: { query: '' },
      review: null,
      reviewShownKey: null,
      add: { open: false, rows: [], busy: false },
      direct: { openName: null, drafts: {}, busyName: null },
      modelEdit: null,
      modelDraft: {},
      killConfirm: null,
      messageDraft: '',
      expandedPosts: new Set(),
      expandedTasks: new Set(),
      graph: { realtime:true, seq:null, playing:false, history:host.clientHeight>=440, zoom:1, panX:0, panY:0, offsets:new Map() },
      busy: new Set(),
      notice: '',
      focusRequest: null,
    };
  }

  function uid(prefix = 'id') {
    idSeq += 1;
    return prefix + '-' + idSeq;
  }

  function svgNode(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value != null) node.setAttribute(key, String(value));
    }
    return node;
  }

  function icon(name, size = 15) {
    const node = svgNode('svg', {
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.75,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    const parts = ICON_PARTS[name] || ICON_PARTS.info;
    for (const [tag, attrs] of parts) node.append(svgNode(tag, attrs));
    return node;
  }

  function el(tag, cls = '', text = null) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  }

  function button(label, cls, onclick, iconName = null, iconSize = 13) {
    const node = el('button', cls || 'btn');
    node.type = 'button';
    if (iconName) node.append(icon(iconName, iconSize));
    if (label) node.append(document.createTextNode(label));
    if (onclick) node.addEventListener('click', onclick);
    return node;
  }

  function setButton(buttonNode, label, iconName = null, iconSize = 13) {
    buttonNode.replaceChildren();
    if (iconName) buttonNode.append(icon(iconName, iconSize));
    if (label) buttonNode.append(document.createTextNode(label));
  }

  function field(labelText, control, cls = 'field') {
    const wrap = el('label', cls);
    wrap.append(el('span', '', labelText), control);
    return wrap;
  }

  function textInput(value, placeholder, focusKey, onInput, opts = {}) {
    const input = el('input');
    input.type = opts.type || 'text';
    input.value = value == null ? '' : String(value);
    input.placeholder = placeholder || '';
    if (focusKey) input.dataset.focusKey = focusKey;
    if (opts.ariaLabel) input.setAttribute('aria-label', opts.ariaLabel);
    if (opts.autocomplete) input.autocomplete = opts.autocomplete;
    if (opts.spellcheck === false) input.spellcheck = false;
    if (onInput) input.addEventListener('input', () => onInput(input.value));
    return input;
  }

  function textArea(value, placeholder, focusKey, onInput, rows = 2, ariaLabel = '') {
    const input = el('textarea');
    input.value = value == null ? '' : String(value);
    input.placeholder = placeholder || '';
    input.rows = rows;
    if (focusKey) input.dataset.focusKey = focusKey;
    if (ariaLabel) input.setAttribute('aria-label', ariaLabel);
    if (onInput) input.addEventListener('input', () => onInput(input.value));
    return input;
  }

  function normalizeName(value) {
    return String(value == null ? '' : value).trim().replace(/^@/, '').toLowerCase();
  }

  function normalizeRecipients(raw, text, agent, data) {
    const out = [];
    const seen = new Set();
    const push = value => {
      const name = normalizeName(value);
      if (!name || seen.has(name)) return;
      seen.add(name);
      out.push(name);
    };
    if (Array.isArray(raw)) {
      for (const item of raw) push(item);
    } else if (typeof raw === 'string' && raw.trim()) {
      if (raw.includes('@')) {
        for (const match of raw.matchAll(/@([a-zA-Z0-9][\w-]*)/g)) push(match[1]);
      } else {
        for (const item of raw.split(/[\s,，]+/)) push(item);
      }
    } else if (typeof text === 'string') {
      for (const match of text.matchAll(/(?:^|[^\w@./-])@([a-zA-Z0-9][\w-]*)/g)) push(match[1]);
      if (!out.length && normalizeName(agent) === 'user') push('all');
    }
    return out;
  }

  function postRecipients(post, data) {
    return normalizeRecipients(post && post.recipients, post && post.text, post && post.agent, data);
  }

  function choicesFor(data) {
    const raw = Array.isArray(data && data.choices)
      ? data.choices
      : Array.isArray(data && data.availableModels)
        ? data.availableModels
        : [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      const model = typeof item === 'string' ? item : item && item.model;
      if (!model || seen.has(model)) continue;
      seen.add(model);
      out.push(typeof item === 'string' ? { model } : { model, ...(item.effort ? { effort: item.effort } : {}) });
    }
    if (!out.length) {
      const fallbacks = [];
      for (const worker of (data && data.draft && data.draft.workers) || []) fallbacks.push(worker && worker.model);
      for (const member of (data && data.members) || []) fallbacks.push(member && member.model);
      for (const model of fallbacks) {
        if (!model || seen.has(model)) continue;
        seen.add(model);
        out.push({ model });
      }
    }
    return out;
  }

  function fillModelSelect(select, choices, value, allowDefault = false) {
    select.replaceChildren();
    if (allowDefault) {
      const option = el('option', '', '默认模型');
      option.value = '';
      select.append(option);
    }
    const models = choices.slice();
    if (value && !models.some(item => item.model === value)) models.push({ model: value });
    for (const item of models) {
      const option = el('option', '', item.effort ? item.model + ' · ' + item.effort : item.model);
      option.value = item.model;
      select.append(option);
    }
    if (!allowDefault && !models.length) {
      const option = el('option', '', '暂无可用模型');
      option.value = '';
      select.append(option);
    }
    select.value = value || '';
  }

  function fillWorkspaceSelect(select, value) {
    select.replaceChildren();
    for (const item of WORKSPACE_OPTIONS) {
      const option = el('option', '', item.label);
      option.value = item.value;
      select.append(option);
    }
    select.value = WORKSPACE_OPTIONS.some(item => item.value === value) ? value : 'inherit';
  }

  function memberRoleLabel(member) {
    if (!member) return '';
    if (member.support === 'monitor' || member.name === 'monitor') return '监工';
    if (member.support === 'narrator' || member.name === 'narrator') return '解说员';
    if (member.role === 'coordinator' || member.name === 'coordinator') return '队长';
    return member.label || '成员';
  }

  function memberUiState(member, data) {
    const killed = !!(member && (member.killed || member.state === 'killed'));
    const working = !killed && !member.held && !member.failure && !member.cut_off &&
      (member.wake_mode === 'working' || member.state === 'working');
    let key = 'waiting';
    let label = '待命';
    if (killed) { key = 'killed'; label = '已退役'; }
    else if (member.failure) { key = 'blocked'; label = '出错'; }
    else if (member.held) { key = 'paused'; label = '已暂停'; }
    else if (member.cut_off) { key = 'stopped'; label = '已中断'; }
    else if (working) { key = 'working'; label = '工作中'; }
    else if (member.waitingForUser) { key = 'waiting'; label = '等你处理'; }
    const group = killed ? 'retired' : working ? 'active' : 'standby';
    const resume = !killed && !working && !!(member.held || member.failure || member.cut_off);
    return { killed, working, key, label, group, resume };
  }

  function formatTime(value, withSeconds = false) {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    try {
      return date.toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        ...(withSeconds ? { second: '2-digit' } : {}),
      });
    } catch {
      return date.toTimeString().slice(0, withSeconds ? 8 : 5);
    }
  }

  function formatTokens(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return '';
    if (number >= 1e6) return (number / 1e6).toFixed(number >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (number >= 1e3) return (number / 1e3).toFixed(number >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return String(Math.round(number));
  }

  function formatActivity(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'object') {
      return String(value.label || value.text || value.detail || value.title || value.kind || '').trim();
    }
    return String(value).trim();
  }

  function lastPostInfo(value) {
    if (value == null) return null;
    if (typeof value === 'string') return value.trim() ? { text: value.trim(), seq: null, time: '' } : null;
    if (typeof value === 'number') return { text: '', seq: value, time: '' };
    if (typeof value === 'object') {
      const text = String(value.text || value.preview || value.summary || value.message || '').trim();
      const seq = Number.isFinite(Number(value.seq)) ? Number(value.seq) : null;
      return text || seq ? { text, seq, time: value.time || '' } : null;
    }
    return null;
  }

  function postKindTag(post) {
    if (!post) return null;
    if (post.kind === 'brief') return { label: '任务', cls: 'accent', task: true };
    const text = String(post.text || '');
    if (/\[done\]/i.test(text)) return { label: '完成', cls: 'success', task: true };
    if (/\[blocked\]/i.test(text)) return { label: '受阻', cls: 'danger', task: true };
    if (/\[stall\]/i.test(text)) return { label: '停滞', cls: 'warn', task: true };
    if (normalizeName(post.agent) === 'user') return { label: '用户', cls: 'accent', task: false };
    return null;
  }

  function appendMentionText(parent, text) {
    const value = String(text || '');
    const pattern = /@[a-zA-Z0-9][\w-]*/g;
    let cursor = 0;
    for (const match of value.matchAll(pattern)) {
      if (match.index > cursor) parent.append(document.createTextNode(value.slice(cursor, match.index)));
      parent.append(el('span', 'mention', match[0]));
      cursor = match.index + match[0].length;
    }
    if (cursor < value.length) parent.append(document.createTextNode(value.slice(cursor)));
  }

  function selectionSnapshot() {
    const active = root.activeElement;
    if (!active) return null;
    const key = active.dataset && active.dataset.focusKey;
    if (!key) return null;
    const info = { key, start: null, end: null };
    try {
      if (typeof active.selectionStart === 'number') info.start = active.selectionStart;
      if (typeof active.selectionEnd === 'number') info.end = active.selectionEnd;
    } catch {}
    return info;
  }

  function captureUi() {
    const focus = selectionSnapshot();
    const oldTab = state.tab;
    let oldBoard = null;
    if (ui && ui.board && ui.board.isConnected) {
      oldBoard = {
        top: ui.board.scrollTop,
        height: ui.board.scrollHeight,
        client: ui.board.clientHeight,
        firstSeq: Number(ui.board.dataset.firstSeq || 0),
      };
      state.board.scrollTop = ui.board.scrollTop;
    }
    if (ui && ui.viewScroll && ui.viewScroll.isConnected) {
      state.tabScroll[oldTab] = ui.viewScroll.scrollTop;
    }
    return { focus, oldTab, oldBoard, oldScrollTop: ui && ui.viewScroll ? ui.viewScroll.scrollTop : 0 };
  }

  function restoreFocus(snapshot, requestedKey = null) {
    const key = requestedKey || (snapshot && snapshot.focus && snapshot.focus.key);
    if (!key) return;
    const targets = root.querySelectorAll('[data-focus-key]');
    let target = null;
    for (const item of targets) {
      if (item.dataset.focusKey === key) { target = item; break; }
    }
    if (!target || target.disabled) return;
    try {
      target.focus({ preventScroll: true });
      if (snapshot && snapshot.focus && snapshot.focus.key === key &&
          typeof target.setSelectionRange === 'function' && snapshot.focus.start != null) {
        target.setSelectionRange(snapshot.focus.start, snapshot.focus.end != null ? snapshot.focus.end : snapshot.focus.start);
      }
    } catch {}
  }

  function stopPlayback() {
    if (playTimer != null) {
      clearInterval(playTimer);
      playTimer = null;
    }
    state.graph.playing = false;
  }

  function startPlayback() {
    if (playTimer != null) clearInterval(playTimer);
    playTimer = setInterval(() => {
      if (!state.graph.playing || !lastData || disposed || graphRt?.drag) return;
      const events = timelineEvents(lastData);
      if (!events.length) {
        stopPlayback();
        state.graph.realtime = true;
        paintGraph();
        return;
      }
      const maxSeq = events[events.length - 1].seq;
      const next = events.find(event => event.seq > Number(state.graph.seq || 0));
      if (!next) {
        stopPlayback();
        state.graph.realtime = true;
        state.graph.seq = maxSeq;
      } else {
        state.graph.seq = next.seq;
        state.graph.realtime = false;
        if (next.seq >= maxSeq) stopPlayback();
      }
      paintGraph();
    }, 720);
  }

  function timelineEvents(data) {
    if (!data) return [];
    const source = Array.isArray(data.timeline) && data.timeline.length
      ? data.timeline
      : (Array.isArray(data.posts) ? data.posts : []);
    const bySeq = new Map();
    for (const raw of source) {
      if (!raw) continue;
      const seq = Number(raw.seq);
      if (!Number.isFinite(seq) || seq <= 0) continue;
      const agent = normalizeName(raw.agent);
      const rawRecipients = raw.recipients !== undefined ? raw.recipients : null;
      const recipients = normalizeRecipients(rawRecipients, raw.text, agent, data);
      const previous = bySeq.get(seq);
      const candidate = {
        seq,
        agent,
        recipients,
        broadcast:raw.broadcast === true, direct:raw.direct,
        kind: raw.kind || '',
        time: raw.time || '',
        text: raw.text || '',
      };
      if (!previous || (rawRecipients != null && recipients.length) || (candidate.time && !previous.time)) {
        bySeq.set(seq, candidate);
      }
      if (candidate.time && !bySeq.get(seq).time) bySeq.get(seq).time = raw.time;
      if (raw.text && !bySeq.get(seq).text) bySeq.get(seq).text = raw.text;
    }
    return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  }

  function reviewFromDraft(draft) {
    const rows = [];
    const supports = {
      monitor: { enabled: false, model: '' },
      narrator: { enabled: false, model: '' },
    };
    for (const worker of (draft && draft.workers) || []) {
      const supportKey = worker.support === 'monitor' || worker.name === 'monitor'
        ? 'monitor'
        : worker.support === 'narrator' || worker.name === 'narrator'
          ? 'narrator'
          : null;
      if (supportKey) supports[supportKey] = { enabled: true, model: worker.model || '' };
      else {
        rows.push({
          id: uid('r'),
          name: worker.name || '',
          role: worker.role || '',
          brief: worker.brief || '',
          model: worker.model || '',
          workspace: worker.workspace || 'inherit',
          fork: worker.fork || '',
        });
      }
    }
    if (!rows.length) rows.push({ id: uid('r'), name: '', role: '', brief: '', model: '', workspace: 'inherit', fork: '' });
    return { key: String(draft && draft.key || ''), rows, supports, feedback: '' };
  }

  function syncDraftState(data) {
    const canReview = !!(data.draft && !data.paused && data.me === 'coordinator');
    if (canReview) {
      const key = String(data.draft.key || '');
      if (!state.review || state.review.key !== key) {
        state.review = reviewFromDraft(data.draft);
        if (state.reviewShownKey !== key) {
          state.tab = 'members';
          state.reviewShownKey = key;
        }
      }
    } else {
      if (state.review && !data.draft && state.tab === 'members') state.tab = 'graph';
      state.review = null;
      state.reviewShownKey = null;
    }
    return canReview;
  }

  async function runAction(key, task, onSuccess) {
    if (state.busy.has(key)) return false;
    state.busy.add(key);
    state.notice = '';
    paint();
    let ok = false;
    try {
      const result = await task();
      ok = result !== false;
      if (ok && onSuccess) onSuccess();
    } catch (error) {
      state.notice = error && error.message ? error.message : String(error || '操作失败');
    } finally {
      state.busy.delete(key);
      paint();
    }
    return ok;
  }

  function openConversation(id) {
    if (!id || typeof actions.open !== 'function') return;
    try {
      const result = actions.open(id);
      if (result && typeof result.catch === 'function') {
        result.catch(error => {
          state.notice = error && error.message ? error.message : String(error || '无法打开对话');
          paint();
        });
      }
    } catch (error) {
      state.notice = error && error.message ? error.message : String(error || '无法打开对话');
      paint();
    }
  }

  function currentTaskList(data) {
    if (Array.isArray(data.tasks)) return data.tasks;
    const posts = Array.isArray(data.posts) ? data.posts : [];
    const members = Array.isArray(data.members) ? data.members : [];
    const tasks = [];
    for (const member of members) {
      if (!member || member.role !== 'worker' || member.support || member.name === 'monitor' || member.name === 'narrator') continue;
      const name = normalizeName(member.name);
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const briefPost = posts.find(post => post && post.kind === 'brief' &&
        (postRecipients(post, data).includes(name) || new RegExp('(?:^|\\s)@' + escaped + '(?:\\s|$)', 'i').test(post.text || '')));
      const ownPosts = posts.filter(post => normalizeName(post && post.agent) === name);
      const lastPost = ownPosts.length ? ownPosts[ownPosts.length - 1] : null;
      let status = 'waiting';
      if (member.killed) status = 'killed';
      else if (member.failure) status = 'blocked';
      else if (member.held || member.cut_off) status = 'stopped';
      else if (lastPost && /\[done\]/i.test(lastPost.text || '')) status = 'done';
      else if (lastPost && /\[(blocked|stall)\]/i.test(lastPost.text || '')) status = 'blocked';
      else if (member.wake_mode === 'working' || member.state === 'working') status = 'working';
      let brief = briefPost ? String(briefPost.text || '') : String(member.brief || '');
      brief = brief.replace(new RegExp('^\\s*@' + escaped + '\\s*', 'i'), '');
      tasks.push({ name: member.name, brief, status, seq: briefPost ? briefPost.seq : 0 });
    }
    return tasks;
  }

  function validateWorkerRows(rows, existingNames = [], allowBlankIgnore = false) {
    const workers = [];
    const names = new Set(existingNames.map(normalizeName));
    const errors = [];
    const seen = new Set();
    const validName = /^[a-z0-9][a-z0-9_-]{0,23}$/;
    for (const row of rows) {
      const name = String(row.name || '').trim().replace(/^@/, '');
      const role = String(row.role || '').trim();
      const brief = String(row.brief || '').trim();
      if (allowBlankIgnore && !name && !role && !brief) continue;
      if (!name) { errors.push('请填写成员名'); continue; }
      if (!validName.test(name)) { errors.push('@' + name + ' 名称需以小写字母或数字开头，最多 24 位'); continue; }
      if (!brief) { errors.push('@' + name + ' 缺少任务说明'); continue; }
      if (names.has(name) || seen.has(name)) { errors.push('@' + name + ' 名字重复或已存在'); continue; }
      seen.add(name);
      const worker = { name, role, brief, workspace: row.workspace || 'inherit' };
      if (row.model) worker.model = row.model;
      if (row.fork) worker.fork = row.fork;
      workers.push(worker);
    }
    return { workers, errors };
  }

  function statusSummary(data, canReview) {
    const members = Array.isArray(data.members) ? data.members : [];
    const working = members.filter(member => member.name !== 'coordinator' && memberUiState(member, data).working).length;
    if (data.retryStop) return { label: '部分未停止', cls: 'danger' };
    if (data.paused) return { label: '已暂停', cls: 'warn' };
    if (data.finished) return { label: '已完成', cls: 'done' };
    if (canReview) return { label: '待确认名单', cls: 'warn' };
    if (working) return { label: working + ' 工作中', cls: 'working' };
    if (members.some(m => m.name === 'coordinator' && memberUiState(m,data).working)) return { label: '主控工作中', cls: 'working' };
    return { label: '待命', cls: '' };
  }

  function paintNotices(shell, data) {
    if (state.notice) {
      const bar = el('div', 'notice-bar');
      bar.append(icon('alert', 14), el('span', 'grow', state.notice));
      const close = button('×', 'ghost', () => { state.notice = ''; paint(); });
      close.setAttribute('aria-label', '关闭提示');
      bar.append(close);
      shell.append(bar);
    } else if (data && data.retryStop) {
      const bar = el('div', 'notice-bar warn');
      bar.append(icon('alert', 14), el('span', 'grow', '部分会话未能停止，请点击“重试停止”。'));
      shell.append(bar);
    }
  }

  function paintHeader(shell, data, canReview) {
    const members = data.members || [];
    const lead = members.find(m => m.name === 'coordinator');
    const count = members.filter(m => m !== lead && !m.killed).length;
    const head = Number(data.head ?? data.posts?.length ?? 0);
    const bar = el('header','toolbar');
    const project = el('div','project');
    const tree = svgNode('svg',{width:14,height:14,viewBox:'0 0 16 16',fill:'none',stroke:'currentColor','aria-hidden':true});
    tree.append(svgNode('path',{d:'M6 2h4v4H6zM8 6v2H3v3m5-3h5v3M1 11h4v4H1zM11 11h4v4h-4z'}));
    const title = el('div','title-text',data.title || 'Swarm 工作台');
    title.title = title.textContent;
    project.append(tree,title);
    const tabs = el('nav','tabs');
    tabs.setAttribute('role','tablist');
    tabs.setAttribute('aria-label','蜂群视图');
    const select = tab => {
      if (state.tab === tab) return;
      stopPlayback();
      state.tab = tab;
      paint();
    };
    const events = timelineEvents(data);
    const graph = swarmGraphData(members,events,head);
    const me = members.find(m => m.name === data.me);
    for (const [key,label,total] of [['overview','总览',count],['board','留言板',head],['graph','关系图',graph.edges.length]]) {
      const tab = button(label,'tab',()=>select(key));
      tab.setAttribute('role','tab');
      tab.setAttribute('aria-label',label);
      tab.setAttribute('aria-description',total+(key==='board' ? ' 条消息' : key==='graph' ? ' 条关系' : ' 名成员'));
      tab.setAttribute('aria-selected',String(state.tab === key));
      tab.dataset.focusKey = 'tab:' + key;
      tab.append(el('span','count',total));
      if (key === 'board' && me?.unread) {
        tab.classList.add('unread');
        tab.title = me.unread + ' 条未读消息';
      }
      tabs.append(tab);
    }
    if (state.tab === 'graph') {
      const history = button('','history',()=>{
        state.graph.history = !state.graph.history;
        if (!state.graph.history) {
          stopPlayback();
          state.graph.realtime = true;
        }
        paint();
      },'clock',13);
      history.title = '时间轴回放';
      history.setAttribute('aria-label',history.title);
      history.setAttribute('aria-pressed',String(state.graph.history));
      history.dataset.focusKey = 'graph-history';
      tabs.append(history);
    }
    const controls = el('div','team-actions');
    function pause(single, resume, retry) {
      const key = single ? 'lead-control' : 'global-control';
      const label = retry ? '重试停止' : (resume ? '继续' : '暂停') + (single ? '主控' : '全部');
      const action = button(state.busy.has(key) ? '处理中…' : label,retry ? 'warn' : 'control',
        () => runAction(key,()=>actions.control(resume ? 'resume' : 'stop',single ? {name:'coordinator'} : {})),
        retry ? 'refresh' : resume ? 'play' : 'pause',12);
      action.title = single ? label + '，工人保持当前状态' : label;
      action.dataset.focusKey = key;
      action.disabled = state.busy.size > 0 || typeof actions.control !== 'function';
      controls.append(action);
    }
    if (data.starting || data.held || (!data.draft && !data.finished && count)) {
      if (lead && !data.held && !data.starting && !data.draft && members.some(m=>m!==lead && !m.killed && !m.support))
        pause(true,memberUiState(lead,data).resume,false);
      pause(false,!data.retryStop && data.paused,data.retryStop);
    }
    const summary = statusSummary(data,canReview);
    const label = data.starting ? '创建中 ' + data.starting.created + '/' + data.starting.count : summary.label;
    const people = button('', 'members-link ' + summary.cls,()=>select(state.tab === 'members' ? 'overview' : 'members'));
    people.append(document.createTextNode(label),icon('next',14));
    people.title = canReview ? '确认成员名单' : '成员管理';
    people.setAttribute('aria-label',people.title + '，' + label);
    people.setAttribute('aria-pressed',String(state.tab === 'members'));
    people.dataset.focusKey = 'tab:members';
    bar.append(project,tabs,controls,people);
    shell.append(bar);
    return {events,graph};
  }

  function paintOverview(body, data, canReview) {
    const scroll = el('div','view-scroll overview-list');
    const inner = el('div','inner');
    const members = data.members || [];
    const tasks = currentTaskList(data);
    const liveMembers = members.filter(member => !member.killed && member.state !== 'killed');
    const working = members.filter(member => memberUiState(member, data).working);
    const waiting = members.filter(member => memberUiState(member, data).group === 'standby');
    const retired = members.filter(member => memberUiState(member, data).group === 'retired');
    const attentionMembers = members.filter(member => member.waitingForUser && !member.killed);
    const blockedTasks = tasks.filter(task => task.status === 'blocked');
    const doneTasks = tasks.filter(task => task.status === 'done');
    const hero = el('section', 'card overview-hero');
    const heroTop = el('div', 'hero-top');
    const heroCopy = el('div', 'hero-copy');
    heroCopy.append(el('div', 'eyebrow', canReview ? '首批成员审阅' : '执行概览'));
    const heroTitle = data.finished ? '这轮蜂群工作已完成' : data.paused ? '蜂群已暂停' : canReview ? '名单确认后才会启动' :
      working.length ? working.length + ' 名成员正在工作' : '蜂群等待下一步';
    heroCopy.append(el('div', 'hero-title', heroTitle));
    heroCopy.append(el('div', 'hero-sub', liveMembers.length + ' 名在册 · ' + working.length + ' 名工作中 · ' +
      (waiting.length + retired.length) + ' 名待命或退役'));
    heroTop.append(heroCopy);
    if (canReview) {
      const go = button('去确认名单', 'btn sm accent', () => { state.tab = 'members'; paint(); }, 'chevron', 12);
      go.dataset.focusKey = 'overview-review';
      heroTop.append(go);
    }
    const metrics = el('div', 'metrics');
    const metric = (value, label) => {
      const box = el('div', 'metric');
      box.append(el('div', 'metric-value', value), el('div', 'metric-label', label));
      return box;
    };
    const liveWorkers = liveMembers.filter(member => member.role === 'worker' && !member.support &&
      member.name !== 'monitor' && member.name !== 'narrator').length;
    metrics.append(
      metric(canReview ? (data.draft && data.draft.workers ? data.draft.workers.length : 0) : liveWorkers, '成员'),
      metric(working.length, '进行中'),
      metric(blockedTasks.length + attentionMembers.length, '需关注'),
      metric(doneTasks.length + '/' + tasks.length, '已完成')
    );
    hero.append(heroTop, metrics);
    const progress = el('div', 'progress');
    const bar = el('span');
    const progressValue = tasks.length ? Math.round((doneTasks.length / tasks.length) * 100) : (data.finished ? 100 : 0);
    bar.style.width = Math.max(0, Math.min(100, progressValue)) + '%';
    progress.append(bar);
    hero.append(progress);
    const completed=new Set(tasks.filter(t=>t.status==='done').map(t=>t.name));
    const totals=ui.network.graph.counts;
    for (const m of members) {
      const info=memberUiState(m,data), me=m.name===data.me;
      const done=info.key==='waiting' && completed.has(m.name);
      const row=el('div','summary-row '+(done?'done':info.key));
      const go=button('','summary-open',()=>openConversation(m.conversation_id));
      go.disabled=!m.conversation_id;
      go.title='打开 @'+m.name+' 对话';
      go.dataset.focusKey='overview-go:'+m.name;
      const copy=el('div','grow');
      const name=el('div','node-line');
      name.append(el('strong','summary-name',m.name==='coordinator'?'指挥官':m.name));
      if (info.working && !m.waitingForUser) name.append(el('span','pixels'));
      if (me) name.append(el('span','summary-tag','本对话'));
      if (m.unread) name.append(el('span','summary-tag',m.unread+' 条未读'));
      const details=el('div','summary-model');
      const status=m.waitingForUser?'待确认':done?'已交差':info.label;
      const description=[m.model,m.effort,m.branch,formatActivity(m.activity)].filter(Boolean).join(' · ');
      details.append(el('span','line-state',status),description?' · '+description:'');
      details.title=details.textContent;
      copy.append(name,details);
      go.append(modelMark(m.model),copy);
      if (totals.get(m.name)) go.append(el('span','node-notes',totals.get(m.name)+' 帖'));
      row.append(go);
      const toggle=button('…','summary-menu',()=>{
        state.members.detail=state.members.detail===m.name?null:m.name;
        paint();
      });
      toggle.setAttribute('aria-label','管理 @'+m.name);
      toggle.setAttribute('aria-expanded',String(state.members.detail===m.name));
      toggle.dataset.focusKey='overview-manage:'+m.name;
      row.append(toggle);
      inner.append(row);
      if (state.members.detail===m.name) inner.append(memberCard(m,data,choicesFor(data)));
    }
    if (canReview) inner.append(hero);

    if (data.overview) {
      const headline = typeof data.overview === 'string' ? data.overview : data.overview.headline;
      if (headline) {
        const note = el('section', 'narrator');
        const noteHead = el('div', 'narrator-head');
        noteHead.append(icon('chat', 13), el('span', '', '解说员总览'));
        if (data.overview && data.overview.as_of_seq != null) {
          noteHead.append(el('span', 'task-seq', '至 #' + data.overview.as_of_seq));
        }
        note.append(noteHead, el('p', '', headline));
        inner.append(note);
      }
    }

    if (Array.isArray(data.launchErrors) && data.launchErrors.length) {
      const box = el('div', 'error-box');
      for (const failure of data.launchErrors) {
        box.append(el('div', '', (failure.name || '成员') + ' · ' + (failure.error || '启动失败')));
      }
      inner.append(box);
    }

    const details=el('details','overview-more');
    details.open=!!state.members.details;
    details.addEventListener('toggle',()=>{ if(details.isConnected) state.members.details=details.open; });
    details.append(el('summary','', '任务详情 · '+doneTasks.length+' / '+tasks.length+' 已完成'));
    if (!canReview) details.append(hero);
    inner.append(details);
    const taskHead = el('div', 'section-head');
    const taskTitle = el('div', 'section-title');
    taskTitle.append(icon('check', 14), el('h3', '', '任务与状态'));
    taskHead.append(taskTitle, el('span', 'section-count', tasks.length + ' 项'));
    details.append(taskHead);
    if (!tasks.length) {
      const empty = el('section', 'card');
      empty.append(el('p', 'muted wrap', canReview ? '确认名单并启动后，这里会显示每名成员的任务与状态。' : '当前还没有任务记录。'));
      details.append(empty);
    } else {
      const list = el('div', 'task-list');
      tasks.forEach((task, index) => {
        const status = TASK_META[task.status] || TASK_META.waiting;
        const card = el('article', 'task-card');
        const head = el('div', 'task-head');
        const statusIcon = el('span', 'task-status-icon ' + status.cls);
        statusIcon.append(icon(status.icon, 12));
        const name = el('div', 'task-name', task.name ? '@' + String(task.name).replace(/^@/, '') : '未命名任务');
        const seq = task.seq ? el('span', 'task-seq', '#' + task.seq) : null;
        const pill = el('span', 'tag ' + (status.cls === 'working' ? 'accent' : status.cls), status.label);
        head.append(statusIcon, name, ...(seq ? [seq] : []), pill);
        card.append(head);
        const briefText = task.brief || '暂无任务说明';
        const brief = el('div', 'task-brief');
        appendMentionText(brief, briefText);
        const key = 'task:' + (task.seq || task.name || index);
        const long = briefText.length > 220;
        if (long && !state.expandedTasks.has(key)) brief.classList.add('collapsed');
        card.append(brief);
        if (long) {
          const toggle = button(state.expandedTasks.has(key) ? '收起' : '展开任务说明', 'text-toggle', null);
          toggle.addEventListener('click', () => {
            if (state.expandedTasks.has(key)) state.expandedTasks.delete(key);
            else state.expandedTasks.add(key);
            brief.classList.toggle('collapsed', !state.expandedTasks.has(key));
            toggle.textContent = state.expandedTasks.has(key) ? '收起' : '展开任务说明';
          });
          card.append(toggle);
        }
        list.append(card);
      });
      details.append(list);
    }

    if (attentionMembers.length || working.some(member => formatActivity(member.activity))) {
      const head = el('div', 'section-head');
      const title = el('div', 'section-title');
      title.append(icon('working', 14), el('h3', '', '当前动态'));
      head.append(title, el('span', 'section-count', [...new Set([...attentionMembers, ...working])].length + ' 名成员'));
      details.append(head);
      const card = el('section', 'card activity-card');
      const rows = [...new Set([...attentionMembers, ...working])].slice(0, 6);
      for (const member of rows) {
        const line = el('div', 'activity-row');
        line.append(el('span', 'activity-dot ' + (member.waitingForUser ? 'attention' : 'working')));
        const copy = el('div', 'activity-copy');
        const titleLine = el('div', 'activity-title');
        titleLine.append(el('span', '', '@' + String(member.name || '').replace(/^@/, '')), el('span', 'tag', memberRoleLabel(member)));
        copy.append(titleLine);
        const activityText = member.waitingForUser
          ? (typeof member.waitingForUser === 'string' ? member.waitingForUser : '正在等待你的确认或回复')
          : (formatActivity(member.activity) || '正在处理当前任务');
        copy.append(el('div', 'activity-text wrap', activityText));
        const info = lastPostInfo(member.lastPost);
        if (info && info.text) copy.append(el('div', 'last-post', (info.seq ? '#' + info.seq + ' ' : '') + info.text));
        line.append(copy);
        card.append(line);
      }
      details.append(card);
    }

    if (canReview) {
      const hint = el('section', 'card');
      hint.style.marginTop = '12px';
      hint.append(el('p', 'muted wrap', '首批成员确认前不会启动对话或消耗模型额度。可以在“成员”页修改模型、工作区，增删成员，并选配监工与解说员。'));
      inner.append(hint);
    }
    scroll.append(inner);
    body.append(scroll);
    ui.viewScroll = scroll;
  }

  function paintBoard(body, data, canReview) {
    const members = Array.isArray(data.members) ? data.members : [];
    const posts = Array.isArray(data.posts) ? data.posts : [];
    const me = members.find(member => normalizeName(member.name) === normalizeName(data.me));
    const lastReadSeq = me && Number.isFinite(Number(me.last_read_seq)) ? Number(me.last_read_seq) : null;
    const tools = el('div', 'board-tools');
    const toolsInner = el('div', 'board-tools-inner');
    const searchRow = el('div', 'board-search-row');
    const searchWrap = el('div', 'search-wrap');
    searchWrap.append(icon('search', 13));
    searchWrap.append(textInput(state.board.query, '搜索留言、成员或 @点名', 'board-search', value => {
      state.board.query = value;
      if (ui && ui.board) ui.board.scrollTop = 0;
      paint();
    }, { type: 'search', ariaLabel: '搜索留言' }));
    const followLabel = el('label', 'switch');
    const follow = el('input');
    follow.type = 'checkbox';
    follow.checked = state.board.follow;
    follow.dataset.focusKey = 'board-follow';
    follow.setAttribute('aria-label', '跟随新消息');
    const track = el('span', 'switch-track');
    track.append(el('span', 'switch-thumb'));
    followLabel.append(follow, track, el('span', '', '跟随'));
    follow.addEventListener('change', () => {
      state.board.follow = follow.checked;
      if (!ui || !ui.board) return;
      if (follow.checked) {
        ui.ignoreScrollUntil = performance.now() + 120;
        ui.board.scrollTop = ui.board.scrollHeight;
      } else state.board.scrollTop = ui.board.scrollTop;
    });
    searchRow.append(searchWrap, followLabel);
    toolsInner.append(searchRow);

    const filters = el('div', 'board-filters');
    const kinds = el('div', 'segmented');
    const jobs=posts.filter(p=>p.kind==='brief').length;
    for (const item of [{id:'all',label:'全部',count:posts.length},{id:'dynamic',label:'进展',count:posts.length-jobs},{id:'task',label:'派单',count:jobs}]) {
      const btn = button(item.label, state.board.kind === item.id ? 'active' : '', () => {
        state.board.kind = item.id;
        if (ui && ui.board) ui.board.scrollTop = 0;
        paint();
      });
      btn.setAttribute('aria-label',item.label);
      btn.append(' '+item.count);
      btn.setAttribute('aria-pressed', state.board.kind === item.id ? 'true' : 'false');
      kinds.append(btn);
    }
    const ribbon=el('div','ribbon');
    const candidates=[{name:'all'},...members];
    if (posts.some(p=>p.agent==='user')) candidates.push({name:'user'});
    if (!candidates.some(m=>m.name===state.board.member)) state.board.member='all';
    for (const m of candidates) {
      const name=m.name;
      const chip=button('','person-filter',()=>{
        state.board.member=name;
        state.board.direction='any';
        state.board.ribbonLeft=ribbon.scrollLeft;
        paint();
      });
      chip.dataset.focusKey='filter:'+name;
      chip.setAttribute('aria-pressed',String(state.board.member===name));
      if (name!=='all' && name!=='user') chip.append(modelMark(m.model));
      chip.append(name==='all'?'全部成员':name==='user'?'你':name);
      if (m.unread) chip.append(el('span','line-state',m.unread));
      ribbon.append(chip);
    }
    ribbon.addEventListener('wheel',e=>{
      if (!e.deltaX && !e.ctrlKey && ribbon.scrollWidth>ribbon.clientWidth) {
        e.preventDefault();
        ribbon.scrollLeft+=e.deltaY;
      }
    },{passive:false});
    ribbon.addEventListener('scroll',()=>{ if (ribbon.isConnected) state.board.ribbonLeft=ribbon.scrollLeft; });
    toolsInner.prepend(ribbon);
    ui.ribbon=ribbon;
    const directionSelect = el('select');
    directionSelect.setAttribute('aria-label', '按收发方向过滤');
    directionSelect.dataset.focusKey = 'board-direction';
    for (const item of [{ id: 'any', label: '收发都看' }, { id: 'sent', label: '仅发出' }, { id: 'received', label: '仅收到' }]) {
      const option = el('option', '', item.label);
      option.value = item.id;
      directionSelect.append(option);
    }
    directionSelect.value = state.board.direction;
    directionSelect.disabled = state.board.member === 'all';
    directionSelect.addEventListener('change', () => {
      state.board.direction = directionSelect.value;
      if (ui && ui.board) ui.board.scrollTop = 0;
      paint();
    });
    filters.append(kinds, directionSelect);
    toolsInner.append(filters);
    tools.append(toolsInner);
    body.append(tools);

    const board = el('div', 'board-scroll');
    const inner = el('div', 'inner');
    board.append(inner);
    const query = state.board.query.trim().toLowerCase();
    const filtered = [];
    for (const post of posts) {
      const recipients = postRecipients(post, data);
      const kindTag = postKindTag(post);
      const bucket = post.kind==='brief' ? 'task' : 'dynamic';
      if (state.board.kind !== 'all' && bucket !== state.board.kind) continue;
      const sender = normalizeName(post.agent);
      if (state.board.member !== 'all') {
        const target = state.board.member;
        const sent = sender === target;
        const received = sender !== target && (recipients.includes(target) || recipients.includes('all'));
        if (state.board.direction === 'sent' && !sent) continue;
        if (state.board.direction === 'received' && !received) continue;
        if (state.board.direction === 'any' && !sent && !received) continue;
      }
      if (query) {
        const haystack = [
          '#' + post.seq,
          post.agent || '',
          post.text || '',
          recipients.map(name => '@' + name).join(' '),
          kindTag ? kindTag.label : '',
        ].join(' ').toLowerCase();
        if (!haystack.includes(query)) continue;
      }
      filtered.push({ post, recipients, kindTag });
    }
    const firstSeq = posts.length ? posts[0].seq : 0;
    board.dataset.firstSeq = String(firstSeq);

    if (data.more) {
      const history = button(state.board.loadingOlder ? '正在加载…' : '加载更早的消息', 'history-btn', async () => {
        if (state.board.loadingOlder || typeof actions.older !== 'function') return;
        state.board.follow = false;
        state.board.loadingOlder = true;
        paint();
        try {
          await actions.older();
        } catch (error) {
          state.notice = error && error.message ? error.message : String(error || '加载历史失败');
        } finally {
          state.board.loadingOlder = false;
          if (!disposed) paint();
        }
      }, 'clock', 12);
      history.disabled = state.board.loadingOlder;
      history.dataset.focusKey = 'board-history';
      inner.append(history);
    }

    if (!filtered.length) {
      const empty = el('section', 'empty-card');
      const emptyIcon = el('div', 'empty-icon');
      emptyIcon.append(icon('board', 18));
      empty.append(emptyIcon, el('h2', '', posts.length ? '没有符合条件的留言' : '还没有留言'),
        el('p', '', posts.length ? '调整搜索词或过滤条件再试。' : (canReview ? '确认首批成员并启动后，任务与回复会显示在这里。' : '队长派工后，任务和回复会显示在这里。')));
      if (posts.length && (state.board.query || state.board.kind !== 'all' || state.board.member !== 'all')) {
        const reset = button('清除过滤', 'btn sm', () => {
          state.board.query = '';
          state.board.kind = 'all';
          state.board.member = 'all';
          state.board.direction = 'any';
          paint();
        });
        reset.style.marginTop = '10px';
        empty.append(reset);
      }
      inner.append(empty);
    } else {
      const palette=['#c17cc0','#27a6bc','#d68256','#81aa6e','#898dd9'];
      const authors=new Map(members.map((m,i)=>[m.name,palette[i%palette.length]]));
      let dividerInserted = false;
      for (const item of filtered) {
        const post = item.post;
        const unread = lastReadSeq != null && Number(post.seq) > lastReadSeq;
        if (unread && !dividerInserted) {
          inner.append(el('div', 'unread-divider', '未读 · 从 #' + post.seq + ' 开始'));
          dividerInserted = true;
        }
        const article = el('article','post'+(post.kind==='brief'?' brief':item.kindTag?.cls==='success'?' done':''));
        const head = el('div', 'post-head');
        const agentName = normalizeName(post.agent);
        const avatar = el('span','post-number','#'+post.seq);
        article.style.setProperty('--author',authors.get(agentName)||'var(--gold)');
        const agent = el('span', 'post-agent', agentName === 'user' ? '你' : '@' + agentName);
        const tag = item.kindTag ? el('span', 'tag ' + item.kindTag.cls, item.kindTag.label) : null;
        const time = el('time', 'post-time', formatTime(post.time));
        if (post.time) time.dateTime = String(post.time);
        head.append(avatar, agent, ...(tag ? [tag] : []));
        if (unread) head.append(el('span', 'tag accent', '未读'));
        head.append(time);
        article.append(head);
        if (post.broadcast) item.recipients=['all'];
        if (item.recipients.length) {
          const recipients = el('div', 'post-recipients');
          const shown = item.recipients.slice(0, 5);
          for (const recipient of shown) {
            const chip = el('span', 'recipient' + (recipient === 'all' ? ' all' : ''), recipient === 'all' ? '@all' : '@' + recipient);
            chip.title = recipient === 'all' ? '全员' : '@' + recipient;
            recipients.append(chip);
          }
          if (item.recipients.length > shown.length) recipients.append(el('span', 'recipient', '+' + (item.recipients.length - shown.length)));
          article.append(recipients);
        }
        const text = String(post.text == null ? '' : post.text);
        const bodyBox = el('div', 'post-body');
        appendMentionText(bodyBox, text);
        const expandKey = 'post:' + post.seq;
        const long = text.length > 520 || text.split('\n').length > 9;
        if (long && !state.expandedPosts.has(expandKey)) bodyBox.classList.add('collapsed');
        article.append(bodyBox);
        if (long) {
          const toggle = button(state.expandedPosts.has(expandKey) ? '收起长消息' : '展开全文 · ' + text.length + ' 字', 'post-toggle', null);
          toggle.setAttribute('aria-expanded', state.expandedPosts.has(expandKey) ? 'true' : 'false');
          toggle.addEventListener('click', () => {
            const expanded = state.expandedPosts.has(expandKey);
            if (expanded) state.expandedPosts.delete(expandKey);
            else state.expandedPosts.add(expandKey);
            bodyBox.classList.toggle('collapsed', expanded);
            toggle.textContent = expanded ? '展开全文 · ' + text.length + ' 字' : '收起长消息';
            toggle.setAttribute('aria-expanded', expanded ? 'false' : 'true');
          });
          article.append(toggle);
        }
        inner.append(article);
      }
    }

    body.append(board);
    ui.board = board;
    ui.follow = follow;
    const liveWorkers = members.filter(member => member.role === 'worker' && !member.killed);
    if (liveWorkers.length && !canReview) {
      const disabled = !!(data.paused || data.held || data.finished || state.busy.has('post'));
      const placeholder = data.finished ? '蜂群已完成' : data.paused || data.held ? '蜂群已暂停，继续后可留言' : '输入留言，@成员 点名';
      const composer = el('div', 'composer');
      const innerComposer = el('div', 'composer-inner');
      const row = el('div', 'composer-row');
      let send = null;
      const area = textArea(state.messageDraft, placeholder, 'board-message', value => {
        state.messageDraft = value;
        if (send) send.disabled = disabled || !value.trim() || typeof actions.control !== 'function';
      }, 1, '给蜂群留言');
      area.disabled = disabled;
      if (!disabled) {
        area.addEventListener('keydown', event => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            if (ui && ui.sendPost) ui.sendPost.click();
          }
        });
      }
      send = button(state.busy.has('post') ? '发送中' : '发送', 'btn primary', async () => {
        const text = state.messageDraft;
        if (!text.trim() || state.busy.has('post') || typeof actions.control !== 'function') return;
        const snapshot = text;
        await runAction('post', () => actions.control('post', { text }), () => {
          if (state.messageDraft === snapshot) state.messageDraft = '';
          state.board.follow = true;
        });
      }, 'send', 12);
      send.disabled = disabled || !state.messageDraft.trim() || typeof actions.control !== 'function';
      send.dataset.focusKey = 'board-send';
      row.append(area, send);
      innerComposer.append(row, el('div', 'composer-hint', disabled ? placeholder : '⌘ / Ctrl + Enter 发送 · 未点名会自动发给全员'));
      composer.append(innerComposer);
      body.append(composer);
      ui.sendPost = send;
    }
  }

  function paintReview(body, data, choices) {
    const review = state.review;
    if (!review) return;
    const scroll = el('div', 'view-scroll');
    const inner = el('div', 'inner');
    const banner = el('section', 'review-banner');
    const bannerHead = el('div', 'review-banner-head');
    const bannerIcon = el('div', 'review-banner-icon');
    bannerIcon.append(icon('shield', 16));
    const bannerCopy = el('div', 'grow');
    bannerCopy.append(el('h3', '', '审阅首批成员'), el('p', '', '确认后才会创建对话并消耗模型额度。可修改名单、模型与工作区，并按需选配监工和解说员。'));
    bannerHead.append(bannerIcon, bannerCopy);
    banner.append(bannerHead);
    inner.append(banner);

    const workerHead = el('div', 'section-head');
    const workerTitle = el('div', 'section-title');
    workerTitle.append(icon('members', 14), el('h3', '', '业务成员'));
    workerHead.append(workerTitle, el('span', 'section-count', review.rows.length + ' 名'));
    inner.append(workerHead);

    review.rows.forEach((row, index) => {
      const card = el('section', 'roster-card');
      const head = el('div', 'form-head');
      const formTitle = el('span', 'form-title', row.name ? '@' + row.name.replace(/^@/, '') : '新成员');
      head.append(el('span', 'form-index', index + 1), formTitle);
      const remove = button('', 'btn sm ghost icon', () => {
        review.rows.splice(index, 1);
        paint();
      }, 'trash', 12);
      remove.setAttribute('aria-label', '删除成员 ' + (row.name || index + 1));
      remove.title = '删除这名成员';
      head.append(remove);
      card.append(head);
      const grid = el('div', 'form-grid');
      const row1 = el('div', 'grid-2');
      const nameInput = textInput(row.name, '例如 frontend', 'review-' + row.id + '-name', value => {
        row.name = value;
        formTitle.textContent = value ? '@' + value.replace(/^@/, '') : '新成员';
        updateReviewFoot();
      }, { spellcheck: false, autocomplete: 'off', ariaLabel: '成员名' });
      const roleInput = textInput(row.role, '例如 前端实现', 'review-' + row.id + '-role', value => {
        row.role = value;
        updateReviewFoot();
      }, { ariaLabel: '角色' });
      row1.append(field('成员名', nameInput), field('角色', roleInput));
      const briefArea = textArea(row.brief, '写清目标、交付物和检查方式', 'review-' + row.id + '-brief', value => {
        row.brief = value;
        updateReviewFoot();
      }, 2, '任务说明');
      const row2 = el('div', 'grid-2');
      const modelSelect = el('select');
      modelSelect.dataset.focusKey = 'review-' + row.id + '-model';
      modelSelect.setAttribute('aria-label', '模型');
      fillModelSelect(modelSelect, choices, row.model, true);
      modelSelect.addEventListener('change', () => { row.model = modelSelect.value; });
      const workspaceSelect = el('select');
      workspaceSelect.dataset.focusKey = 'review-' + row.id + '-workspace';
      workspaceSelect.setAttribute('aria-label', '工作区');
      fillWorkspaceSelect(workspaceSelect, row.workspace);
      workspaceSelect.addEventListener('change', () => { row.workspace = workspaceSelect.value; });
      row2.append(field('模型', modelSelect), field('工作区', workspaceSelect));
      grid.append(row1, field('任务说明', briefArea), row2);
      card.append(grid);
      if (row.fork) card.append(el('div', 'form-hint', '继承 @' + row.fork + ' 的对话历史（fork）'));
      inner.append(card);
    });

    if (!review.rows.length) {
      const none = el('section', 'card');
      none.append(el('p', 'muted', '名单为空，请添加至少一名业务成员。'));
      inner.append(none);
    }
    const addRow = button('添加成员', 'btn sm', () => {
      const row = { id: uid('r'), name: '', role: '', brief: '', model: '', workspace: 'inherit', fork: '' };
      review.rows.push(row);
      state.focusRequest = 'review-' + row.id + '-name';
      paint();
    }, 'plus', 12);
    addRow.style.marginTop = '8px';
    addRow.dataset.focusKey = 'review-add-worker';
    inner.append(addRow);

    const supportHead = el('div', 'section-head');
    const supportTitle = el('div', 'section-title');
    supportTitle.append(icon('shield', 14), el('h3', '', '可选辅助角色'));
    supportHead.append(supportTitle, el('span', 'section-count', '不会改动项目文件'));
    inner.append(supportHead);
    const stack = el('div', 'support-stack');
    for (const key of ['monitor', 'narrator']) {
      const def = SUPPORT_DEFS[key];
      const support = review.supports[key];
      const card = el('section', 'support-card');
      const checkbox = el('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !!support.enabled;
      checkbox.setAttribute('aria-label', '启用' + def.label);
      checkbox.dataset.focusKey = 'review-support-' + key;
      const copy = el('div', 'support-copy');
      const title = el('div', 'support-title');
      title.append(el('span', '', def.label), el('span', 'tag', def.name));
      copy.append(title, el('div', 'support-desc', def.brief));
      const modelSelect = el('select');
      modelSelect.className = 'support-model';
      modelSelect.disabled = !support.enabled;
      modelSelect.setAttribute('aria-label', def.label + '模型');
      modelSelect.dataset.focusKey = 'review-support-' + key + '-model';
      fillModelSelect(modelSelect, choices, support.model, true);
      modelSelect.addEventListener('change', () => { support.model = modelSelect.value; });
      checkbox.addEventListener('change', () => { support.enabled = checkbox.checked; paint(); });
      copy.append(modelSelect);
      card.append(checkbox, copy);
      stack.append(card);
    }
    inner.append(stack);

    const feedback = el('section', 'feedback-card');
    feedback.append(el('div', 'field-label', '退回队长修改意见'));
    const feedbackArea = textArea(review.feedback, '例如：拆成前后端两组，再补一名检查成员…', 'review-feedback-' + review.key, value => {
      review.feedback = value;
      const revise = inner.querySelector('[data-focus-key="review-revise"]');
      if (revise) revise.disabled = !value.trim() || state.busy.has('review-revise');
    }, 2, '修改意见');
    feedback.append(feedbackArea);
    const feedbackActions = el('div', 'inline-actions');
    const revise = button(state.busy.has('review-revise') ? '退回中…' : '退回队长修改', 'btn sm', () => {
      const text = review.feedback.trim();
      if (!text || state.busy.has('review-revise') || typeof actions.control !== 'function') return;
      runAction('review-revise', () => actions.control('revise', { key: data.draft.key, text }));
    });
    revise.disabled = !review.feedback.trim() || state.busy.has('review-revise');
    revise.dataset.focusKey = 'review-revise';
    feedbackActions.append(revise);
    feedback.append(feedbackActions);
    inner.append(feedback);
    scroll.append(inner);
    body.append(scroll);
    ui.viewScroll = scroll;

    const payload = () => {
      const validated = validateWorkerRows(review.rows, [], true);
      const workers = validated.workers.slice();
      const errors = validated.errors.slice();
      if (!workers.length) errors.unshift('至少保留一名业务成员');
      for (const key of ['monitor', 'narrator']) {
        const support = review.supports[key];
        if (!support.enabled) continue;
        const def = SUPPORT_DEFS[key];
        workers.push({ name: def.name, role: def.role, brief: def.brief, workspace: 'inherit', ...(support.model ? { model: support.model } : {}) });
      }
      return { workers, errors };
    };
    const foot = el('footer', 'review-foot');
    const footInner = el('div', 'review-foot-inner');
    const copy = el('div', 'review-foot-copy');
    copy.append(el('div', 'strong', ''), el('div', '', ''));
    const launch = button(state.busy.has('review-launch') ? '启动中…' : '确认启动', 'btn primary', () => {
      if (state.busy.has('review-launch') || typeof actions.control !== 'function') return;
      const current = payload();
      if (current.errors.length) {
        state.notice = current.errors[0];
        paint();
        return;
      }
      runAction('review-launch', () => actions.control('launch', { key: data.draft.key, workers: current.workers }));
    }, 'check', 13);
    launch.dataset.focusKey = 'review-launch';
    footInner.append(copy, launch);
    foot.append(footInner);
    body.append(foot);

    function updateReviewFoot() {
      const current = payload();
      const titleNode = copy.children[0];
      const detailNode = copy.children[1];
      titleNode.textContent = current.errors.length ? '名单仍需检查' : ('将启动 ' + current.workers.length + ' 名成员');
      detailNode.textContent = current.errors.length ? current.errors[0] : '启动后将直接派工并消耗模型额度';
      copy.title = current.errors.join('；');
      launch.disabled = !!data.starting || !!current.errors.length || state.busy.has('review-launch');
    }
    updateReviewFoot();
  }

  function validateAddedRows(rows, members) {
    return validateWorkerRows(rows, members.map(member => member && member.name), false);
  }

  function paintAddForm(parent, data, choices) {
    const members = Array.isArray(data.members) ? data.members : [];
    const form = el('section', 'add-card');
    const head = el('div', 'form-head');
    const title = el('div', 'form-title', '追加成员');
    title.style.fontSize = '12.5px';
    const close = button('取消', 'btn sm ghost', () => {
      state.add.open = false;
      state.add.rows = [];
      paint();
    });
    head.append(icon('plus', 14), title, close);
    form.append(head);
    const stack = el('div');
    state.add.rows.forEach((row, index) => {
      const card = el('section', 'roster-card');
      card.style.marginTop = index ? '8px' : '0';
      const rowHead = el('div', 'form-head');
      const rowTitle = el('span', 'form-title', row.name ? '@' + row.name.replace(/^@/, '') : '新成员');
      rowHead.append(el('span', 'form-index', index + 1), rowTitle);
      if (state.add.rows.length > 1) {
        const del = button('', 'btn sm ghost icon', () => {
          state.add.rows.splice(index, 1);
          paint();
        }, 'trash', 12);
        del.setAttribute('aria-label', '删除新成员');
        rowHead.append(del);
      }
      card.append(rowHead);
      const grid = el('div', 'form-grid');
      const row1 = el('div', 'grid-2');
      const nameInput = textInput(row.name, '例如 reviewer', 'add-' + row.id + '-name', value => {
        row.name = value;
        rowTitle.textContent = value ? '@' + value.replace(/^@/, '') : '新成员';
        updateAddForm();
      }, { spellcheck: false, autocomplete: 'off', ariaLabel: '成员名' });
      const roleInput = textInput(row.role, '例如 检查成员', 'add-' + row.id + '-role', value => {
        row.role = value;
        updateAddForm();
      }, { ariaLabel: '角色' });
      row1.append(field('成员名', nameInput), field('角色', roleInput));
      const briefArea = textArea(row.brief, '写清这名成员要完成的任务', 'add-' + row.id + '-brief', value => {
        row.brief = value;
        updateAddForm();
      }, 2, '任务说明');
      const row2 = el('div', 'grid-2');
      const modelSelect = el('select');
      modelSelect.dataset.focusKey = 'add-' + row.id + '-model';
      modelSelect.setAttribute('aria-label', '模型');
      fillModelSelect(modelSelect, choices, row.model, true);
      modelSelect.addEventListener('change', () => { row.model = modelSelect.value; });
      const workspaceSelect = el('select');
      workspaceSelect.dataset.focusKey = 'add-' + row.id + '-workspace';
      workspaceSelect.setAttribute('aria-label', '工作区');
      fillWorkspaceSelect(workspaceSelect, row.workspace);
      workspaceSelect.addEventListener('change', () => { row.workspace = workspaceSelect.value; });
      row2.append(field('模型', modelSelect), field('工作区', workspaceSelect));
      const forkSelect = el('select');
      forkSelect.dataset.focusKey = 'add-' + row.id + '-fork';
      forkSelect.setAttribute('aria-label', '分叉来源');
      const none = el('option', '', '新建独立对话');
      none.value = '';
      forkSelect.append(none);
      for (const member of members) {
        if (!member || !member.name) continue;
        const option = el('option', '', '继承 @' + member.name + ' 的对话历史');
        option.value = member.name;
        forkSelect.append(option);
      }
      forkSelect.value = row.fork || '';
      forkSelect.addEventListener('change', () => { row.fork = forkSelect.value; });
      grid.append(row1, field('任务说明', briefArea), row2, field('对话来源（可选）', forkSelect));
      card.append(grid);
      stack.append(card);
    });
    form.append(stack);
    const errorBox = el('div', 'form-error');
    errorBox.style.display = 'none';
    form.append(errorBox);
    const footer = el('div', 'add-footer');
    const more = button('再加一名', 'btn sm ghost', () => {
      const row = { id: uid('a'), name: '', role: '', brief: '', model: '', workspace: 'inherit', fork: '' };
      state.add.rows.push(row);
      state.focusRequest = 'add-' + row.id + '-name';
      paint();
    }, 'plus', 12);
    const actionsBox = el('div', 'inline-actions');
    actionsBox.style.marginTop = '0';
    const submit = button(state.add.busy ? '追加中…' : '确认追加', 'btn sm primary', async () => {
      if (state.add.busy || typeof actions.control !== 'function') return;
      const current = validateAddedRows(state.add.rows, members);
      if (current.errors.length) {
        state.notice = current.errors[0];
        paint();
        return;
      }
      state.add.busy = true;
      paint();
      try {
        const ok = await actions.control('add', { workers: current.workers });
        if (ok !== false) {
          state.add.open = false;
          state.add.rows = [];
        }
      } catch (error) {
        state.notice = error && error.message ? error.message : String(error || '追加成员失败');
      } finally {
        state.add.busy = false;
        if (!disposed) paint();
      }
    }, 'check', 12);
    submit.dataset.focusKey = 'add-submit';
    actionsBox.append(submit);
    footer.append(more, actionsBox);
    form.append(footer);
    parent.append(form);

    function updateAddForm() {
      const current = validateAddedRows(state.add.rows, members);
      errorBox.textContent = current.errors[0] || '';
      errorBox.style.display = current.errors.length ? '' : 'none';
      submit.disabled = state.add.busy || !!current.errors.length;
    }
    updateAddForm();
  }

  function paintMembers(body, data, choices, canReview) {
    if (canReview) {
      paintReview(body, data, choices);
      return;
    }
    const scroll = el('div', 'view-scroll');
    const inner = el('div', 'inner');
    const members = Array.isArray(data.members) ? data.members : [];
    const toolbar = el('div', 'members-toolbar');
    const searchWrap = el('div', 'search-wrap');
    searchWrap.append(icon('search', 13));
    searchWrap.append(textInput(state.members.query, '搜索成员、角色或模型', 'members-search', value => {
      state.members.query = value;
      paint();
    }, { type: 'search', ariaLabel: '搜索成员' }));
    const canAdd = !data.paused && !data.finished && !data.retryStop;
    const addButton = button(state.add.open ? '收起追加' : '追加成员', 'btn sm', () => {
      if (state.add.open) {
        state.add.open = false;
        state.add.rows = [];
      } else {
        state.add.open = true;
        state.add.rows = [{ id: uid('a'), name: '', role: '', brief: '', model: '', workspace: 'inherit', fork: '' }];
        state.focusRequest = 'add-' + state.add.rows[0].id + '-name';
      }
      paint();
    }, state.add.open ? 'x' : 'plus', 12);
    addButton.disabled = !canAdd && !state.add.open;
    addButton.title = canAdd ? '追加一名或多名成员' : '蜂群暂停或结束后不能追加成员';
    addButton.dataset.focusKey = 'members-add';
    toolbar.append(searchWrap, addButton);
    inner.append(toolbar);
    if (state.add.open) paintAddForm(inner, data, choices);

    const query = state.members.query.trim().toLowerCase();
    const filtered = members.filter(member => {
      if (!query) return true;
      const text = [
        member.name,
        memberRoleLabel(member),
        member.model,
        member.label,
        formatActivity(member.activity),
        member.branch,
        member.workspace,
        member.failure,
      ].join(' ').toLowerCase();
      return text.includes(query);
    });
    const grouped = { active: [], standby: [], retired: [] };
    for (const member of filtered) grouped[memberUiState(member, data).group].push(member);
    if (query && !filtered.length) {
      const empty = el('section', 'empty-card');
      const emptyIcon = el('div', 'empty-icon');
      emptyIcon.append(icon('members', 18));
      empty.append(emptyIcon, el('h2', '', '没有匹配的成员'), el('p', '', '换个名字、角色或模型关键词试试。'));
      inner.append(empty);
    } else {
      for (const group of [{ key: 'active', label: '活跃' }, { key: 'standby', label: '待命' }, { key: 'retired', label: '已退役' }]) {
        const listMembers = grouped[group.key];
        if (!listMembers.length && (query || group.key === 'retired')) continue;
        const head = el('div', 'group-head');
        head.append(el('h3', '', group.label), el('span', 'section-count', listMembers.length + ' 人'), el('span', 'line'));
        inner.append(head);
        const list = el('div', 'member-list');
        for (const member of listMembers) list.append(memberCard(member, data, choices));
        inner.append(list);
      }
    }
    scroll.append(inner);
    body.append(scroll);
    ui.viewScroll = scroll;
  }

  function memberCard(member, data, choices) {
    const stateInfo = memberUiState(member, data);
    const name = normalizeName(member.name);
    const card = el('article', 'member-card' + (stateInfo.killed ? ' retired' : ''));
    card.dataset.member = name;
    const main = el('div', 'member-main');
    const avatar = el('div', 'member-avatar');
    avatar.append(document.createTextNode((name.slice(0, 2) || '?').toUpperCase()));
    avatar.append(el('span', 'state-dot ' + (stateInfo.key === 'working' ? 'working' : stateInfo.key === 'killed' ? 'killed' : stateInfo.key === 'blocked' ? 'blocked' : '')));
    const copy = el('div', 'member-copy');
    const nameRow = el('div', 'member-name-row');
    const displayName = name === 'coordinator' ? '队长 coordinator' : name;
    nameRow.append(el('span', 'member-name', '@' + displayName.replace(/^@/, '')));
    if (name === normalizeName(data.me)) nameRow.append(el('span', 'tag accent', '本对话'));
    nameRow.append(el('span', 'tag ' + (stateInfo.key === 'working' ? 'accent' : stateInfo.key === 'blocked' ? 'danger' : stateInfo.key === 'waiting' && member.waitingForUser ? 'warn' : ''), stateInfo.label));
    const role = memberRoleLabel(member);
    const modelText = member.model || (member.role === 'coordinator' ? '当前对话模型' : '默认模型');
    copy.append(nameRow, el('div', 'member-sub', role + ' · ' + modelText));
    const activity = formatActivity(member.activity);
    if (activity) {
      const line = el('div', 'activity-line');
      line.append(el('span', 'mini-dot'), el('span', 'grow', activity));
      copy.append(line);
    }
    if (member.waitingForUser) {
      const waiting = el('div', 'attention');
      waiting.append(icon('alert', 12), el('span', 'grow', typeof member.waitingForUser === 'string' ? member.waitingForUser : '正在等待你确认或回复'));
      copy.append(waiting);
    }
    const last = lastPostInfo(member.lastPost);
    if (last && (last.text || last.seq)) {
      const text = (last.seq ? '#' + last.seq + ' ' : '') + (last.text || '最近发帖');
      const line = el('div', 'last-post', text);
      line.title = text;
      copy.append(line);
    }
    if (member.failure && !member.killed) copy.append(el('div', 'failure-line', '错误 · ' + member.failure));
    const meta = el('div', 'meta-line');
    if (member.label && member.label !== role) meta.append(el('span', 'meta-chip', member.label));
    const tokens = formatTokens(member.totalTokens);
    if (tokens) {
      const chip = el('span', 'meta-chip', tokens + ' tokens');
      chip.title = Number(member.totalTokens).toLocaleString() + ' tokens';
      meta.append(chip);
    }
    if (member.unread) meta.append(el('span', 'meta-chip', member.unread + ' 未读'));
    if (member.branch) {
      const chip = el('span', 'meta-chip', member.branch);
      chip.title = member.workspace ? member.workspace + ' · ' + member.branch : member.branch;
      meta.append(chip);
    } else if (member.workspace && member.workspace_mode !== 'inherit') {
      const chip = el('span', 'meta-chip', member.workspace);
      chip.title = member.workspace;
      meta.append(chip);
    }
    if (meta.childNodes.length) copy.append(meta);
    main.append(avatar, copy);
    card.append(main);

    const actionsRow = el('div', 'member-actions');
    if (member.conversation_id) {
      const open = button('查看对话', 'btn sm', () => openConversation(member.conversation_id), 'open', 12);
      open.disabled = typeof actions.open !== 'function';
      open.dataset.focusKey = 'member-open:' + name;
      actionsRow.append(open);
    }
    if (name !== 'coordinator' && !stateInfo.killed) {
      const canToggle = !data.finished && !data.retryStop && !data.paused && typeof actions.control === 'function';
      const toggle = button(stateInfo.resume ? '恢复' : '暂停', 'btn sm', () => {
        if (state.busy.has('toggle:' + name)) return;
        runAction('toggle:' + name, () => actions.control(stateInfo.resume ? 'resume' : 'stop', { name: member.name }));
      }, stateInfo.resume ? 'play' : 'pause', 12);
      toggle.disabled = !canToggle || state.busy.has('toggle:' + name);
      toggle.title = data.paused ? '蜂群已暂停，请先用顶部“继续全部”' : stateInfo.resume ? '恢复这名成员' : '暂停这名成员';
      toggle.dataset.focusKey = 'member-toggle:' + name;
      actionsRow.append(toggle);

      const canChangeModel = !member.held && !data.paused && !data.finished &&
        choices.length > 0 && typeof actions.control === 'function';
      const modelBtn = button('换模型', 'btn sm', () => {
        state.modelEdit = state.modelEdit === name ? null : name;
        if (state.modelEdit === name) state.modelDraft[name] = member.model || (choices[0] && choices[0].model) || '';
        paint();
      }, 'model', 12);
      modelBtn.disabled = !canChangeModel;
      modelBtn.title = canChangeModel ? (stateInfo.working ? '切换将中断当前轮并用新模型继续' : '为待命成员更换模型') : '当前无法切换模型';
      modelBtn.setAttribute('aria-expanded', state.modelEdit === name ? 'true' : 'false');
      modelBtn.dataset.focusKey = 'member-model:' + name;
      actionsRow.append(modelBtn);

      const direct = button('私聊', 'btn sm', () => {
        state.direct.openName = state.direct.openName === name ? null : name;
        paint();
      }, 'chat', 12);
      direct.setAttribute('aria-pressed', state.direct.openName === name ? 'true' : 'false');
      direct.dataset.focusKey = 'member-direct:' + name;
      actionsRow.append(direct);

      const killBtn = button('结束', 'btn sm danger', () => {
        state.killConfirm = state.killConfirm === name ? null : name;
        paint();
      }, 'kill', 12);
      killBtn.disabled = !!data.retryStop || state.busy.has('kill:' + name);
      killBtn.setAttribute('aria-expanded', state.killConfirm === name ? 'true' : 'false');
      killBtn.dataset.focusKey = 'member-kill:' + name;
      actionsRow.append(killBtn);
    }
    if (stateInfo.killed && member.branch) {
      const note = el('span', 'muted', '工作文件与分支已保留');
      note.style.fontSize = '10.5px';
      note.style.alignSelf = 'center';
      actionsRow.append(note);
    }
    if (actionsRow.childNodes.length) card.append(actionsRow);

    if (state.modelEdit === name && name !== 'coordinator' && !stateInfo.killed) {
      const panel = el('div', 'inline-panel');
      const select = el('select');
      select.setAttribute('aria-label', '新模型');
      select.dataset.focusKey = 'model-select:' + name;
      fillModelSelect(select, choices, state.modelDraft[name] || member.model || '', false);
      select.addEventListener('change', () => { state.modelDraft[name] = select.value; });
      const applyRow = el('div', 'inline-actions');
      const cancel = button('取消', 'btn sm ghost', () => {
        state.modelEdit = null;
        paint();
      });
      const apply = button(state.busy.has('model:' + name) ? '应用中…' : '应用', 'btn sm primary', () => {
        const model = select.value;
        if (!model || state.busy.has('model:' + name)) return;
        runAction('model:' + name, () => actions.control('model', { name: member.name, model }), () => {
          state.modelEdit = null;
        });
      }, 'check', 12);
      apply.disabled = !select.value || state.busy.has('model:' + name);
      apply.dataset.focusKey = 'model-apply:' + name;
      applyRow.append(cancel, apply);
      if (stateInfo.working) panel.append(el('p','muted','应用新模型会中断当前回合，随后接着执行。'));
      panel.append(field('切换为', select), applyRow);
      card.append(panel);
    }

    if (state.killConfirm === name && !stateInfo.killed) {
      const box = el('div', 'confirm-box');
      box.append(el('div', '', '结束 @' + name + '？其对话与工作文件会保留，但成员不能再被唤醒或派工。'));
      const buttons = el('div', 'inline-actions');
      const cancel = button('取消', 'btn sm ghost', () => {
        state.killConfirm = null;
        paint();
      });
      const confirm = button(state.busy.has('kill:' + name) ? '结束中…' : '确认结束', 'btn sm danger', () => {
        if (state.busy.has('kill:' + name)) return;
        runAction('kill:' + name, () => actions.control('kill', { name: member.name }), () => {
          state.killConfirm = null;
          state.modelEdit = null;
          if (state.direct.openName === name) state.direct.openName = null;
        });
      }, 'kill', 12);
      confirm.disabled = state.busy.has('kill:' + name);
      confirm.dataset.focusKey = 'kill-confirm:' + name;
      buttons.append(cancel, confirm);
      box.append(buttons);
      card.append(box);
    }

    if (state.direct.openName === name && !stateInfo.killed) {
      const panel = el('form', 'inline-panel');
      panel.addEventListener('submit', event => { event.preventDefault(); });
      let send = null;
      const area = textArea(state.direct.drafts[name] || '', '直接给 @' + name + ' 发私信，不显示在留言板', 'direct:' + name, value => {
        state.direct.drafts[name] = value;
        if (send) send.disabled = !value.trim() || state.busy.has('direct:' + name);
      }, 2, '私聊 @' + name);
      const actionsBox = el('div', 'inline-actions');
      const close = button('关闭', 'btn sm ghost', () => {
        state.direct.openName = null;
        paint();
      });
      send = button(state.busy.has('direct:' + name) ? '发送中…' : '发送私聊', 'btn sm primary', () => {
        const text = state.direct.drafts[name] || '';
        if (!text.trim() || state.busy.has('direct:' + name) || typeof actions.control !== 'function') return;
        const snapshot = text;
        runAction('direct:' + name, () => actions.control('direct', { name: member.name, text }), () => {
          if (state.direct.drafts[name] === snapshot) delete state.direct.drafts[name];
        });
      }, 'send', 12);
      send.disabled = !(state.direct.drafts[name] || '').trim() || state.busy.has('direct:' + name);
      send.dataset.focusKey = 'direct-send:' + name;
      actionsBox.append(close, send);
      panel.append(area, actionsBox);
      card.append(panel);
    }
    return card;
  }

  function modelMark(model) {
    const key = (model || '').toLowerCase();
    const mark = svgNode('svg',{width:13,height:13,viewBox:'0 0 16 16','aria-hidden':true});
    if (key.includes('gemini')) {
      mark.append(svgNode('path',{d:'M1 13 5.6 4Q8 -1 10.4 4L15 13H12L8 5 4 13Z',fill:'#428bfa'}),
        svgNode('path',{d:'M5.6 4Q8 -1 10.4 4L12 7 9 7 8 5 7 7 4 7Z',fill:'#ef624a'}),
        svgNode('path',{d:'M4 7H7L5.5 10H2.5Z',fill:'#e8bc37'}),
        svgNode('path',{d:'M9 7H12L13.5 10H10.5Z',fill:'#46bd81'}));
    } else if (key.includes('deepseek')) {
      mark.append(svgNode('path',{d:'M2 4Q6 1 11 7Q11 3 15 3L14 6 16 7 12 8Q11 15 5 13Q0 11 2 4M3 5Q4 10 10 11L7 8Q5 5 3 5',fill:'currentColor','fill-rule':'evenodd'}));
    } else if (/gpt|astra|codex/.test(key)) {
      mark.append(svgNode('path',{d:'M1 7Q1 2 6 2Q9-1 12 3Q16 4 15 9Q16 12 12 13Q10 17 6 14Q2 14 2 10Q0 9 1 7',fill:'#7185ff'}),
        svgNode('path',{d:'M4 8h2l1-3 2 6 1-3h2',fill:'none',stroke:'#34364f','stroke-width':1.25}));
    } else return icon('graph',13);
    return mark;
  }

  function drawMap(layout,computed,data) {
    const plane = el('div','map-plane');
    plane.style.width = layout.width + 'px';
    plane.style.height = layout.height + 'px';
    const positions = new Map(layout.nodes.map(n=>[n.name,n]));
    const pairs = new Set(computed.edges.map(edge=>edge.from+'→'+edge.to));
    const view = state.graph;
    for (const node of layout.nodes) {
      const offset = view.offsets.get(node.name);
      if (offset) { node.x+=offset.x; node.y+=offset.y; node.moved=true; }
    }
    const size = {width:layout.width,height:layout.height,'aria-hidden':true};
    const svg = svgNode('svg',size);
    const ports = svgNode('svg',{...size,class:'ports'});
    const marker = svgNode('marker',{id:'sw-arrow',viewBox:'0 0 12 12',refX:11,refY:6,markerWidth:12,markerHeight:12,markerUnits:'userSpaceOnUse',orient:'auto'});
    marker.append(svgNode('path',{d:'M2 3 7 6 2 9',fill:'none',stroke:'var(--track)','stroke-width':1.15}));
    svg.append(marker);
    plane.append(svg);
    const wires = [];
    const edges=computed.edges.slice();
    const at=computed.current;
    if (!view.realtime && at?.broadcast && positions.has(at.agent)) {
      for (const to of at.recipients) {
        if (!positions.has(to) || at.agent===to) continue;
        const key=at.agent+'→'+to;
        computed.activeNodes.add(to);
        computed.activePairs.add(key);
        if (!pairs.has(key)) edges.push({from:at.agent,to,weight:0});
      }
    }
    for (const {from,to,weight} of edges) {
      const a=positions.get(from), b=positions.get(to);
      if (!a || !b) continue;
      const active = !view.realtime && computed.activePairs.has(from+'→'+to);
      const wire=svgNode('g',{class:'wire'+(active?' active':'')});
      const line=svgNode('path',{class:weight?'graph-edge':'graph-edge broadcast','marker-end':'url(#sw-arrow)'});
      const title=svgNode('title');
      title.textContent='@'+from+' → @'+to+(weight?' · 点名 '+weight+' 次':' · 群发');
      wire.append(title,line);
      const badge = weight > 1 ? svgNode('g') : null;
      if (badge) {
        const width=10+String(weight).length*6;
        const label=svgNode('text',{y:0});
        label.textContent=String(weight);
        badge.append(svgNode('rect',{x:-width/2,y:-8,width,height:16,rx:8}),label);
        wire.append(badge);
      }
      svg.append(wire);
      const start=svgNode('circle',{class:'port',r:3}), end=svgNode('circle',{class:'port',r:3});
      ports.append(start,end);
      const reverse=pairs.has(to+'→'+from);
      function position() {
        const p=swarmGraphLink(a,b,layout.card,reverse);
        line.setAttribute('d',p.d);
        start.setAttribute('cx',p.x); start.setAttribute('cy',p.y);
        end.setAttribute('cx',p.u); end.setAttribute('cy',p.v);
        badge?.setAttribute('transform','translate('+p.mx+' '+p.my+')');
      }
      position();
      wires.push({wire,from,to,position});
    }
    const highlight = name => {
      plane.classList.toggle('inspect',!!name);
      for (const e of wires) e.wire.classList.toggle('lit',e.from===name || e.to===name);
    };
    const {counts}=computed;
    const done=new Set((data.tasks||[]).filter(t=>t.status==='done').map(t=>t.name));
    const levels = new Map(choicesFor(data).map(c=>[c.model,c.effort]));
    for (const {member,name,x,y} of layout.nodes) {
      const info=view.realtime ? memberUiState(member,data) : {key:'replay',label:'回放'};
      const lead = name === 'coordinator';
      const effort = member.effort || (!lead && levels.get(member.model));
      const model = member.model || (lead ? '当前对话模型' : '默认模型');
      const level = effort ? ' · ' + (effort === 'xhigh' ? 'XHigh' : effort[0].toUpperCase()+effort.slice(1)) : '';
      const delivered = info.key==='waiting' && done.has(name);
      const node = button('','node '+(delivered?'done':info.key),()=>openConversation(member.conversation_id));
      node.classList.toggle('current',data.me===name);
      node.addEventListener('pointerenter',()=>highlight(name));
      node.addEventListener('pointerleave',()=>highlight(null));
      node.addEventListener('focus',()=>highlight(name));
      node.addEventListener('blur',()=>highlight(null));
      node.classList.toggle('attention',view.realtime && !!member.waitingForUser);
      node.classList.toggle('selected',!state.graph.realtime && computed.activeNodes.has(name));
      node.style.cssText = 'left:'+(x-layout.card/2)+'px;top:'+(y-26)+'px;width:'+layout.card+'px';
      node.dataset.member = name;
      positions.get(name).element=node;
      node.dataset.focusKey = 'graph-member:'+name;
      const status = view.realtime && member.waitingForUser ? '待确认' : delivered ? '已交差' : info.label;
      const notes = counts.get(name) || 0;
      node.title = '@'+name+' · '+memberRoleLabel(member)+' · '+status+'\n'+model+level+' · '+notes+' 帖';
      node.setAttribute('aria-label','打开 @'+name+' 对话，'+status+'，'+model+level);
      const first = el('span','node-line');
      first.append(modelMark(member.model),el('span','node-text',lead ? '指挥官' : name));
      if (info.working && !member.waitingForUser) first.append(el('span','pixels'));
      else if (view.realtime) first.append(el('span','node-state',delivered ? '✓' : status));
      const second = el('span','node-line node-meta');
      second.append(el('span','node-text',model+level));
      if (notes) second.append(el('span','node-notes',notes+' 帖'));
      if (info.working && !member.waitingForUser) {
        const glow=svgNode('svg',{class:'shine',width:layout.card,height:52,'aria-hidden':true});
        for (let i=0;i<2;i++) glow.append(svgNode('rect',{x:.5,y:.5,width:layout.card-1,height:51,rx:11,pathLength:100}));
        node.append(glow);
      }
      node.classList.toggle('raised',view.raised===name);
      node.append(first,second);
      plane.append(node);
    }
    plane.append(ports);
    graphRt.svgWrap.replaceChildren(plane);
    Object.assign(graphRt,{plane,layout,positions});
    transformMap();
    function move(name,dx,dy) {
      const n=positions.get(name);
      const offset=view.offsets.get(name)||{x:0,y:0};
      view.offsets.set(name,{x:offset.x+dx,y:offset.y+dy});
      n.x+=dx; n.y+=dy; n.moved=true;
      const card=n.element;
      card.style.left=n.x-layout.card/2+'px';
      card.style.top=n.y-26+'px';
      for (const edge of wires) if (edge.from===name || edge.to===name) edge.position();
    }
    graphRt.move=move;
  }

  function transformMap() {
    const {plane,svgWrap,layout,reset,minus,plus} = graphRt;
    const {zoom,panX,panY}=state.graph;
    const x=(svgWrap.clientWidth-layout.width*zoom)/2+panX;
    const y=Math.max(0,(svgWrap.clientHeight-layout.height*zoom)/2)+panY;
    plane.style.transform='translate('+x+'px,'+y+'px) scale('+zoom+')';
    svgWrap.style.backgroundPosition=x+'px '+y+'px';
    svgWrap.style.backgroundSize=22*zoom+'px '+22*zoom+'px';
    reset.textContent=Math.round(zoom*100)+'%';
    minus.disabled=zoom<=.35;
    plus.disabled=zoom>=2.5;
  }

  function mapNavigation(frame,rt) {
    const {svgWrap:area}=rt, view=state.graph;
    const toolbar=el('div','zoom');
    function zoom(factor,point) {
      const rect=area.getBoundingClientRect(), before=rt.plane.getBoundingClientRect();
      const x=point?.clientX ?? rect.left+rect.width/2;
      const y=point?.clientY ?? rect.top+rect.height/2;
      const old=view.zoom;
      view.zoom=Math.max(.35,Math.min(2.5,old*factor));
      view.panX+=(x-before.left-before.width/2)*(1-view.zoom/old);
      view.panY=y-rect.top-(y-before.top)*view.zoom/old-Math.max(0,(rect.height-rt.layout.height*view.zoom)/2);
      transformMap();
    }
    const zoomActions=[
      ['minus','−','缩小',()=>zoom(1/1.2)],
      ['reset','100%','重置缩放、位置和卡片布局',()=>{
        Object.assign(view,{panX:0,panY:0,zoom:1});
        view.offsets.clear();view.raised=null;
        paintGraph();
      }],
      ['plus','+','放大',()=>zoom(1.2)]
    ];
    for (const [key,text,label,fn] of zoomActions) {
      const control=button(text,key==='reset'?'percent':'scale',fn);
      control.title=label;
      control.setAttribute('aria-label',label);
      control.dataset.focusKey='zoom-'+key;
      rt[key]=control;
      toolbar.append(control);
    }
    frame.append(toolbar);
    function pan(dx,dy) {
      view.panX+=dx;
      view.panY+=dy;
      transformMap();
    }
    area.addEventListener('wheel',e=>{
      if (!rt.plane) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) zoom(Math.exp(-e.deltaY*.004),e);
      else pan(-e.deltaX,-e.deltaY);
    },{passive:false});
    area.addEventListener('pointerdown',e=>{
      if (!e.isPrimary || e.button!==0 || rt.drag) return;
      (e.target.closest('.node') || area).setPointerCapture(e.pointerId);
      rt.drag={id:e.pointerId,name:e.target.closest('.node')?.dataset.member,x:e.clientX,y:e.clientY};
    });
    area.addEventListener('pointermove',e=>{
      const d=rt.drag;
      if (!d || d.id!==e.pointerId) return;
      const dx=e.clientX-d.x,dy=e.clientY-d.y;
      if (!d.moved) {
        if (Math.hypot(dx,dy)<4) return;
        area.setPointerCapture(d.id);
        d.moved=true;
        area.classList.add('moving');
        if (d.name) {
          rt.plane.querySelector('.raised')?.classList.remove('raised');
          view.raised=d.name;
          rt.positions.get(d.name).element.classList.add('raised');
        }
      }
      d.x=e.clientX;d.y=e.clientY;
      if (d.name) rt.move(d.name,dx/view.zoom,dy/view.zoom);
      else pan(dx,dy);
    });
    function end(e) {
      if (e.pointerId!==rt.drag?.id) return;
      if (e.type==='lostpointercapture' && e.target!==area && area.hasPointerCapture(e.pointerId)) return;
      const {name,moved}=rt.drag;
      if (name && moved) {
        const rect=area.getBoundingClientRect(), box=rt.positions.get(name).element.getBoundingClientRect();
        const stay=(a,b,min,max)=>Math.max(min-a,Math.min(max-b,0));
        rt.move(name,stay(box.left,box.right,rect.left+3,rect.right-3)/view.zoom,
          stay(box.top,box.bottom,rect.top+3,rect.bottom-3)/view.zoom);
      }
      rt.cancelClick=moved;
      rt.drag=null;
      area.classList.remove('moving');
      if (rt.refresh) requestAnimationFrame(()=>{if (rt===graphRt) paint();});
    }
    area.addEventListener('click',e=>{
      if (e.detail && rt.cancelClick) { e.preventDefault(); e.stopPropagation(); }
    },true);
    for (const type of ['pointerup','pointercancel','lostpointercapture']) area.addEventListener(type,end);
    area.addEventListener('keydown',e=>{
      const step={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[e.key];
      if (!step) return;
      e.preventDefault();
      const name=e.target.closest('.node')?.dataset.member;
      if (e.shiftKey && name) rt.move(name,...step);
      else pan(...step);
    });
    area.addEventListener('focusin',e=>{
      if (rt.drag || !e.target.matches('.node')) return;
      const rect=area.getBoundingClientRect(), card=e.target.getBoundingClientRect();
      if (card.top<rect.top || card.bottom>rect.bottom || card.left<rect.left || card.right>rect.right)
        pan(rect.left+rect.width/2-card.left-card.width/2,rect.top+rect.height/2-card.top-card.height/2);
    });
  }

  function paintGraph() {
    if (!graphRt || !lastData || disposed) return;
    const data = lastData;
    const events = ui.network.events;
    const maxSeq = events.length ? events[events.length - 1].seq : 0;
    const minSeq = 0;
    if (!events.length) state.graph.seq = 0;
    else if (state.graph.realtime || state.graph.seq == null) state.graph.seq = maxSeq;
    else state.graph.seq = Math.max(minSeq, Math.min(maxSeq, Number(state.graph.seq)));
    const seq = state.graph.seq;
    const visible = data.members.filter(m => !Number.isInteger(m.brief) || m.brief <= seq);
    const computed = state.graph.realtime ? ui.network.graph : swarmGraphData(visible,events,seq);
    graphRt.width = graphRt.svgWrap.clientWidth || host.clientWidth;
    const layout = swarmGraphLayout(visible,graphRt.width);
    graphRt.stats.textContent = layout.nodes.length + ' 成员 · ' + computed.edges.length + ' 条关系';
    graphRt.range.min = String(events.length ? minSeq : 1);
    graphRt.range.max = String(events.length ? maxSeq : 1);
    graphRt.range.value = String(events.length ? seq : 1);
    graphRt.range.disabled = !events.length;
    const percent = maxSeq > minSeq ? ((seq - minSeq) / (maxSeq - minSeq)) * 100 : 100;
    graphRt.range.style.setProperty('--progress', Math.max(0, Math.min(100, percent)) + '%');
    graphRt.range.setAttribute('aria-valuetext', events.length ? ('#' + seq + (state.graph.realtime ? ' 实时' : '')) : '无历史消息');
    graphRt.first.textContent = events.length ? '起点' : '';
    graphRt.current.textContent = events.length ? (state.graph.realtime ? '实时 #' + seq : '#' + seq) : '无消息';
    graphRt.last.textContent = events.length ? '#' + maxSeq : '';
    const previous = seq > 0;
    const next = events.find(event => event.seq > seq);
    graphRt.prev.disabled = !previous || state.graph.playing;
    graphRt.begin.disabled = !previous;
    graphRt.next.disabled = !next || state.graph.playing;
    graphRt.play.disabled = !events.length;
    setButton(graphRt.play, state.graph.playing ? '暂停' : '播放', state.graph.playing ? 'pause' : 'play', 12);
    graphRt.play.classList.toggle('active', state.graph.playing);
    graphRt.play.setAttribute('aria-pressed', state.graph.playing ? 'true' : 'false');
    graphRt.live.classList.toggle('active', state.graph.realtime);
    graphRt.live.setAttribute('aria-pressed', state.graph.realtime ? 'true' : 'false');

    drawMap(layout,computed,data);
    graphRt.info.replaceChildren();
    const current = computed.current;
    if (!current) {
      graphRt.info.append(el('span', 'muted', events.length ? '派工前 · 共 '+maxSeq+' 条留言' : '还没有历史消息。'));
    } else {
      const meta=el('div','event-meta');
      const sender=current.agent==='user'?'你':current.agent==='coordinator'?'指挥官':'@'+current.agent;
      const targets=current.broadcast?['all',...(current.direct||[])]:current.recipients;
      const recipients=targets.length ? ' → '+targets.map(name=>'@'+name).join(' ') : '';
      const line='#'+current.seq+' '+sender+recipients;
      const text=(data.posts?.find(p=>p.seq===current.seq)?.text || current.text || '').replace(/^(?:@[\w-]+[,:]?\s+)+/,'').replace(/\s+/g,' ');
      meta.append(el('span','event-route',line));
      if (text) meta.append(el('span','event-summary',text));
      meta.title=[line,text].join('\n');
      graphRt.info.append(meta);
    }
  }

  function paintGraphTab(body) {
    const map = el('section','map');
    const frame = el('div','map-window');
    const svgWrap = el('div','map-scroll');
    svgWrap.tabIndex=0;
    svgWrap.setAttribute('aria-description','拖动空白处平移，拖动卡片单独调整。方向键平移，Shift 加方向键移动聚焦的卡片。');
    svgWrap.setAttribute('role','group');
    svgWrap.setAttribute('aria-label','成员点名关系图');
    const stats = el('span','timeline-label');
    const info = el('div','graph-event');
    const controls = el('section','graph-controls');
    controls.hidden = !state.graph.history;
    const timelineHead = el('div', 'timeline-head');
    timelineHead.append(el('strong', '', '时间轴'),stats);
    const range = el('input', 'timeline-range');
    range.type = 'range';
    range.min = '1';
    range.max = '1';
    range.value = '1';
    range.step = '1';
    range.dataset.focusKey = 'graph-range';
    range.setAttribute('aria-label', '关系图时间轴');
    range.addEventListener('input', () => {
      stopPlayback();
      state.graph.realtime = false;
      state.graph.seq = Number(range.value);
      paintGraph();
    });
    const ends = el('div', 'timeline-ends');
    const first = el('span', '', '');
    const current = el('span', '', '无消息');
    const last = el('span', '', '');
    ends.append(first, current, last);
    const buttons = el('div', 'graph-buttons');
    const begin=button('起点','btn sm',()=>{
      stopPlayback();
      state.graph.realtime=false;
      state.graph.seq=0;
      paintGraph();
    });
    begin.dataset.focusKey='graph-begin';
    const prev = button('上一步', 'btn sm', () => stepGraph(-1), 'prev', 12);
    prev.dataset.focusKey = 'graph-prev';
    const play = button('播放', 'btn sm', () => toggleGraphPlayback(), 'play', 12);
    play.dataset.focusKey = 'graph-play';
    const next = button('下一步', 'btn sm', () => stepGraph(1), 'next', 12);
    next.dataset.focusKey = 'graph-next';
    const live = button('实时', 'btn sm', () => {
      stopPlayback();
      state.graph.realtime = true;
      const events = timelineEvents(lastData);
      state.graph.seq = events.length ? events[events.length - 1].seq : 0;
      paintGraph();
    }, 'radio', 12);
    live.dataset.focusKey = 'graph-live';
    buttons.append(begin,prev,play,next,live);
    controls.append(timelineHead, info, range, ends, buttons);
    frame.append(svgWrap);
    map.append(frame,controls);
    body.append(map);
    graphRt = { svgWrap, info, stats, range, first, current, last, begin, prev, play, next, live };
    mapNavigation(frame,graphRt);
  }

  function stepGraph(delta) {
    const events = timelineEvents(lastData);
    if (!events.length) return;
    stopPlayback();
    state.graph.realtime = false;
    const seq = state.graph.seq ?? events[events.length - 1].seq;
    if (delta < 0) {
      const previous = [...events].reverse().find(event => event.seq < seq);
      state.graph.seq = previous?.seq ?? 0;
    } else {
      const next = events.find(event => event.seq > seq);
      if (next) state.graph.seq = next.seq;
    }
    paintGraph();
  }

  function toggleGraphPlayback() {
    const events = timelineEvents(lastData);
    if (!events.length) return;
    if (state.graph.playing) {
      stopPlayback();
      paintGraph();
      return;
    }
    const maxSeq = events[events.length - 1].seq;
    if (state.graph.realtime || state.graph.seq == null || Number(state.graph.seq) >= maxSeq) {
      state.graph.seq = 0;
      state.graph.realtime = false;
    }
    state.graph.playing = true;
    startPlayback();
    paintGraph();
  }

  function paintEmpty(error) {
    const shell = el('div', 'shell');
    const topbar = el('header', 'topbar');
    const brand = el('div', 'brand');
    brand.append(icon('logo', 17));
    const titleWrap = el('div', 'title-wrap');
    titleWrap.append(el('div', 'title-text', 'Swarm 工作台'), el('div', 'subtitle', error ? '读取失败' : '多会话协作'));
    topbar.append(brand, titleWrap);
    shell.append(topbar);
    const body = el('div', 'body');
    const scroll = el('div', 'view-scroll');
    const inner = el('div', 'inner');
    const card = el('section', 'empty-card');
    const emptyIcon = el('div', 'empty-icon');
    emptyIcon.append(icon(error ? 'alert' : 'logo', 19));
    card.append(emptyIcon, el('h2', '', error ? '暂时无法读取蜂群' : '让多个会话一起工作'));
    if (error) {
      card.append(el('p', 'wrap', error), el('p', 'wrap', '请稍后重试，或检查扩展服务是否正常。'));
    } else {
      card.append(el('p', '', '在本机项目的输入框中发送 /swarm 和任务。当前对话会成为队长，工人各自在独立对话中工作。'));
      card.append(el('code', '', '/swarm 分两组检查前端和后端，汇总测试结果'));
      card.append(el('p', '', '每个工作中的会话都会消耗额度，待命时不调用模型。'));
    }
    inner.append(card);
    scroll.append(inner);
    body.append(scroll);
    shell.append(body);
    root.append(shell);
    ui = { shell };
  }

  function paint() {
    if (disposed) return;
    if (!lastData) {
      if (ui && ui.shell) ui.shell.remove();
      graphRt = null;
      ui = null;
      paintEmpty(lastError);
      restoreFocus(null, state.focusRequest);
      state.focusRequest = null;
      return;
    }
    const snapshot = captureUi();
    if (ui && ui.shell) ui.shell.remove();
    graphRt = null;
    ui = null;
    const data = lastData;
    const choices = choicesFor(data);
    const canReview = syncDraftState(data);
    const shell = el('div', 'shell');
    const network=paintHeader(shell,data,canReview);
    paintNotices(shell, data);
    const body = el('div', 'body');
    shell.append(body);
    ui = { shell, body, network, viewScroll: null, board: null, follow: null, sendPost: null, ignoreScrollUntil: 0 };

    if (canReview && state.tab === 'members') paintReview(body, data, choices);
    else if (state.tab === 'board') paintBoard(body, data, canReview);
    else if (state.tab === 'members') paintMembers(body, data, choices, canReview);
    else if (state.tab === 'graph') paintGraphTab(body, data);
    else paintOverview(body, data, canReview);

    root.append(shell);

    if (graphRt) paintGraph();
    if (ui.ribbon) ui.ribbon.scrollLeft=state.board.ribbonLeft||0;
    if (ui.viewScroll) {
      const top = snapshot.oldTab === state.tab ? snapshot.oldScrollTop : (state.tabScroll[state.tab] || 0);
      ui.viewScroll.scrollTop = top;
    }
    if (ui.board) {
      const board = ui.board;
      let nextTop = state.board.scrollTop;
      if (state.board.follow) nextTop = board.scrollHeight;
      else if (snapshot.oldBoard) {
        const newFirst = Number(board.dataset.firstSeq || 0);
        const prepended = snapshot.oldBoard.firstSeq && newFirst && newFirst < snapshot.oldBoard.firstSeq;
        nextTop = prepended ? snapshot.oldBoard.top + board.scrollHeight - snapshot.oldBoard.height : snapshot.oldBoard.top;
      }
      ui.ignoreScrollUntil = performance.now() + 100;
      board.scrollTop = nextTop;
      board.addEventListener('scroll', () => {
        if (!ui || ui.board !== board) return;
        state.board.scrollTop = board.scrollTop;
        if (performance.now() < ui.ignoreScrollUntil) return;
        const distance = board.scrollHeight - board.scrollTop - board.clientHeight;
        if (state.board.follow && distance > 52) {
          state.board.follow = false;
          if (ui.follow) ui.follow.checked = false;
        }
      }, { passive: true });
    }
    const requested = state.focusRequest;
    state.focusRequest = null;
    restoreFocus(snapshot, requested);
  }

  function render(data, error) {
    if (disposed) return;
    const message = error && error.message ? error.message : (typeof error === 'string' ? error : '');
    if (!data) {
      lastData = null;
      lastError = message;
      if (!message && currentId != null) {
        stopPlayback();
        lastView={id:currentId,tab:state.tab,graph:state.graph};
        currentId = null;
        state = freshState();
        graphRt = null;
      }
      paint();
      return;
    }
    const nextId = String(data.id || data.swarmId || data.title || 'swarm');
    if (nextId === currentId && graphRt?.drag) {
      lastData=data;
      graphRt.refresh=true;
      return;
    }
    if (nextId !== currentId) {
      stopPlayback();
      currentId = nextId;
      state = freshState();
      if (lastView?.id===nextId) {
        state.tab=lastView.tab;
        state.graph=lastView.graph;
      }
      lastView=null;
      graphRt = null;
    }
    lastData = data;
    lastError = '';
    paint();
  }

  const resize = new ResizeObserver(() => {
    if (!graphRt || graphRt.drag) return;
    if (graphRt.svgWrap.clientWidth !== graphRt.width) paintGraph();
    else transformMap();
  });
  resize.observe(host);
  return {
    render,
    dispose() {
      resize.disconnect();
      disposed = true;
      stopPlayback();
      layoutStyle.remove();
      host.remove();
      ui = null;
      graphRt = null;
    },
  };
}
