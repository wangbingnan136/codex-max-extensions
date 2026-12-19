// 管理器沙箱与 Codex 内的设置面板共用此实现。scripts/render_catalog.py 会将它内联到 settings.html。
function orchSettings({ container, config, load, save, dark, onConfig, onTheme }) {
  const doc = container.ownerDocument;
  const en = /^en/i.test(doc.documentElement.lang || globalThis.navigator?.language || "");
  const t = (zh, english) => en ? english : zh;
  const create = (tag, text, parent = container) => {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  const root = create("div");
  root.className = "orch-options";
  const theme = value => root.classList.toggle("orch-dark", !!value);
  theme(dark);
  create("style", `
    .orch-options{--fg:#242537;--sub:#63657b;--line:#cdcee1;--paper:#fff;--ink:#5351ba;
      color:var(--fg);font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;min-width:0;padding:8px;color-scheme:light}
    .orch-options.orch-dark{--fg:#eeeff7;--sub:#abacc4;--line:#515164;--paper:#272733;--ink:#b4afff;background:#1e1e29;color-scheme:dark}
    .orch-options *{box-sizing:border-box}
    .orch-options label{display:block;margin-bottom:12px;font-weight:500}
    .orch-options select{display:block;max-width:100%;width:100%;height:32px;border:1px solid var(--line);border-radius:8px;
      background-color:var(--paper);color:var(--fg);padding:0 7px;margin:5px 0 0;font:inherit;font-weight:400;text-overflow:ellipsis}
    .orch-options select:focus-visible,.orch-options button:focus-visible{outline:2px solid var(--ink);outline-offset:1px}
    .orch-options section+section{border-top:1px solid var(--line);padding-top:13px;margin-top:15px}
    .orch-options small{display:block;color:var(--sub);font-size:11px;line-height:1.45;font-weight:400;margin-top:4px;overflow-wrap:anywhere}
    .orch-options footer{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:9px}
    .orch-options button{cursor:pointer;border:0;border-radius:7px;background:transparent;color:var(--ink);font:inherit;padding:6px 4px}
    .orch-options button:last-child{background:#5351ba;color:white;padding:6px 15px;font-weight:500}
    .orch-options :disabled{opacity:.62;cursor:default}
  `, root);
  let models = [], busy = false, dirty = false, closed = false;
  const fields = {};
  const roles = ["planner", "executor"];
  const read = () => Object.fromEntries(Object.entries(fields).map(([key, el]) => [key, el.value]));
  const option = (field, value, text) => {
    const el = create("option", text, field);
    el.value = value;
  };
  const selected = role => models.find(m => m.id === fields[role].value);
  function efforts(role, value) {
    const field = fields[role + "Effort"], model = selected(role);
    field.replaceChildren();
    option(field, "", t("模型默认", "Model default") + (model?.preferred ? " · " + model.preferred : ""));
    for (const effort of model?.efforts || []) option(field, effort, effort);
    field.value = model?.efforts.includes(value) ? value : "";
    field.disabled = busy || !model?.efforts.length;
    fields[role].title = model?.id || "";
    return !!value && value !== field.value;
  }
  for (const role of roles) {
    const group = create("section", "", root);
    const title = role === "planner" ? t("规划模型（A）", "Planner (A)") : t("执行模型（B）", "Executor (B)");
    const effort = role === "planner" ? t("规划模型思考强度", "Planner effort") : t("执行模型思考强度", "Executor effort");
    for (const [key, name] of [[role, title], [role + "Effort", effort]]) {
      const label = create("label", name, group);
      const field = fields[key] = create("select", "", label);
      field.name = key;
      field.setAttribute("aria-label", name);
      field.onchange = () => {
        dirty = true;
        const reset = key === role && efforts(role, fields[role + "Effort"].value);
        update(reset ? t("原档位不可用，已切换为模型默认。", "Effort reset to model default.") : "");
      };
    }
  }
  const status = create("small", "", root);
  status.setAttribute("role", "status");
  const footer = create("footer", "", root);
  const refresh = create("button", t("刷新列表", "Refresh"), footer);
  const submit = create("button", t("保存设置", "Save"), footer);
  refresh.type = submit.type = "button";
  function update(message) {
    refresh.disabled = busy;
    submit.disabled = busy || !roles.every(selected);
    for (const role of roles) {
      fields[role].disabled = busy || !models.length;
      fields[role + "Effort"].disabled = busy || !selected(role)?.efforts.length;
    }
    status.textContent = message || (submit.disabled ? t("请选择两个可用模型。", "Choose both models.") :
      t("可选模型 " + models.length + " 个", models.length + " models available"));
  }
  function fill(values) {
    let reset = false;
    for (const role of roles) {
      const field = fields[role], id = values[role];
      field.replaceChildren();
      const known = models.some(m => m.id === id);
      if (!known) {
        option(field, "", id ? t("原模型不可用，请重选", "Unavailable — select again") : t("请选择模型", "Select model"));
        field.options[0].disabled = true;
      }
      for (const model of models) {
        const duplicate = models.some(other => other !== model && other.label === model.label);
        option(field, model.id, duplicate ? model.id : model.label);
      }
      field.value = known ? id : "";
      reset = efforts(role, values[role + "Effort"]) || reset;
    }
    update(!models.length ? t("未读取到模型，请检查模型目录后刷新。", "No models found. Check the catalog and refresh.") :
      reset && roles.every(selected) ? t("不支持的档位已切换为模型默认，保存后生效。", "Unsupported effort reset. Save to apply.") : "");
  }
  async function reload() {
    const draft = dirty ? read() : config;
    busy = true;
    update(t("正在读取模型…", "Loading models…"));
    try {
      const rows = await load();
      if (!closed) models = Array.isArray(rows) ? rows : [];
    } catch { models = []; }
    if (closed) return;
    busy = false;
    fill(dirty ? draft : config);
  }
  refresh.onclick = reload;
  submit.onclick = async () => {
    if (busy || !roles.every(selected)) return;
    const values = read();
    busy = true;
    update(t("正在保存…", "Saving…"));
    try {
      if (await save(values) === false) throw Error();
      if (closed) return;
      config = values;
      dirty = busy = false;
      update(t("设置已保存", "Saved"));
    } catch {
      busy = false;
      if (!closed) update(t("保存失败，请重试。", "Could not save. Try again."));
    }
  };
  const disposeConfig = onConfig?.(next => {
    if (!dirty && !busy && !closed) { config = next; fill(next); }
  });
  const disposeTheme = onTheme?.(theme);
  void reload();
  return () => { closed = true; disposeConfig?.(); disposeTheme?.(); root.remove(); };
}
