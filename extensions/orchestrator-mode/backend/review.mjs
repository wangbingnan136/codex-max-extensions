import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
export default ({ provide, dataDir }) => {
  const file = path.join(dataDir, "review-counts.json");
  let rows = {};
  try {
    rows = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let counts = new Map();
  for (const [key, value] of Object.entries(rows)) {
    const row = Array.isArray(value) ? { calls: value } : value;
    if (Array.isArray(row?.calls) && row.calls.every((callId) => typeof callId === "string"))
      counts.set(key, row);
  }
  function save(next) {
    const tmp = file + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(next)), { flag: "wx", mode: 0o600 });
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  function check({ id, turn, call, stop, required }) {
    if (!id || !turn) throw Error("Missing turn");
    const key = id + ":" + turn;
    const previous = counts.get(key) || { calls: [] };
    const calls = previous.calls;
    const due = required || calls.length >= 30;
    const retry = Boolean(previous.requested);
    if ((due && !stop) || (stop && (!due || retry)) || (!stop && call && calls.includes(call))) {
      return { due, retry, count: calls.length };
    }
    const row = stop ? { calls, requested: true } : { calls: [...calls, call || randomUUID()] };
    const next = new Map(counts);
    next.delete(key);
    next.set(key, row);
    while (next.size > 256) next.delete(next.keys().next().value);
    save(next);
    counts = next;
    return { due, retry, count: row.calls.length };
  }
  provide("orchModeReview", { check });
  return {};
};
