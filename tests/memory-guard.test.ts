// 内存守护：页面侧的阈值、回收结果和操作确认。进程采样与分组在 Rust 的 memory.rs 里测。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

const packageDir = path.resolve(import.meta.dirname, "../extensions/memory-guard");
const source = readFileSync(path.join(packageDir, "guard.js"), "utf8");
const shard = ts.createSourceFile("guard.js", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

function declaration(name: string): string {
  for (const statement of shard.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) return statement.getText(shard);
    if (ts.isVariableStatement(statement)) {
      const hit = statement.declarationList.declarations.some(
        (item) => ts.isIdentifier(item.name) && item.name.text === name,
      );
      if (hit) return statement.getText(shard);
    }
  }
  assert.fail(`分片里找不到 ${name}`);
}

type Level = "ok" | "warn" | "danger";
type Config = {
  cpuYellowPercent?: number;
  cpuRedPercent?: number;
  memoryYellowMb?: number;
  memoryRedMb?: number;
  sustainSeconds?: number;
};

const sandboxSource = [
  declaration("codexPlusMemoryState"),
  declaration("codexPlusMemoryConfigNumber"),
  declaration("codexPlusMemoryLevel"),
  declaration("codexPlusMemoryFormatParts"),
  declaration("codexPlusMemoryMetricLevel"),
  declaration("codexPlusMemoryLevelLabel"),
  "return { level: codexPlusMemoryLevel, formatParts: codexPlusMemoryFormatParts, metricLevel: codexPlusMemoryMetricLevel, levelLabel: codexPlusMemoryLevelLabel };",
].join("\n");

function sandbox(config: Config) {
  return new Function("codexPlusMemoryHost", sandboxSource)({ config: () => config }) as {
    level: (sample: unknown, now: number) => Level;
    formatParts: (bytes: number) => { number: string; unit: string };
    metricLevel: (value: number, yellow: number, red: number) => Level;
    levelLabel: (level: Level) => string;
  };
}

function sample(cpu: number, memoryMb: number) {
  return { status: "ok", pageCpuPercent: cpu, memoryBytes: memoryMb * 1024 * 1024 };
}

test("CPU 要连续超阈值满 30 秒才变黄 / 变红，掉下来重新计时", () => {
  const ui = sandbox({});
  const now = 1_000;
  assert.equal(ui.level(sample(60, 100), now), "ok", "第一次超阈值只开始计时");
  assert.equal(ui.level(sample(60, 100), now + 29_000), "ok", "未满 30 秒不变色");
  assert.equal(ui.level(sample(60, 100), now + 30_000), "warn");
  assert.equal(ui.level(sample(90, 100), now + 31_000), "warn", "红色阈值刚开始计时");
  assert.equal(ui.level(sample(90, 100), now + 61_000), "danger");
  assert.equal(ui.level(sample(10, 100), now + 62_000), "ok", "CPU 掉下来后不再保持黄色");
  assert.equal(ui.level(sample(60, 100), now + 63_000), "ok", "重新从 0 计时");
});

test("内存阈值即时生效，不需要持续；CPU 与内存任一满足就取更高等级", () => {
  const ui = sandbox({});
  assert.equal(ui.level(sample(0, 2048), 0), "warn");
  assert.equal(ui.level(sample(0, 4096), 0), "danger");
  assert.equal(ui.level(sample(0, 1024), 0), "ok");
  assert.equal(ui.level({ status: "failed" }, 0), "ok", "没有采样时按普通色显示");
  const custom = sandbox({ cpuYellowPercent: 10, memoryYellowMb: 100 });
  assert.equal(custom.level(sample(0, 100), 0), "warn", "阈值来自拓展配置");
});

test("仪表数字拆段、单项等级与状态标签保持一致", () => {
  const ui = sandbox({});
  assert.deepEqual(ui.formatParts(3.19 * 1024 * 1024 * 1024), { number: "3.19", unit: "GB" });
  assert.deepEqual(ui.formatParts(174 * 1024 * 1024), { number: "174", unit: "MB" });
  assert.deepEqual(ui.formatParts(4.8 * 1024 * 1024), { number: "4.8", unit: "MB" });
  assert.equal(ui.metricLevel(1000, 2048, 4096), "ok");
  assert.equal(ui.metricLevel(2048, 2048, 4096), "warn");
  assert.equal(ui.metricLevel(4096, 2048, 4096), "danger");
  assert.equal(ui.levelLabel("ok"), "运行平稳");
  assert.equal(ui.levelLabel("warn"), "占用偏高");
  assert.equal(ui.levelLabel("danger"), "负载过高");
});

const summarySource = [
  declaration("codexPlusMemoryFormatBytes"),
  declaration("codexPlusMemoryBytesChange"),
  declaration("codexPlusMemoryReclaimSummary"),
  "return { change: codexPlusMemoryBytesChange, summary: codexPlusMemoryReclaimSummary };",
].join("\n");

const summary = new Function("codexPlusMemoryHost", summarySource)({ config: () => ({}) }) as {
  change: (before?: number, after?: number) => string;
  summary: (result: unknown) => string;
};

test("回收结果同时报告 JS 堆回收量和渲染进程 RSS 前后", () => {
  assert.equal(summary.change(1500 * 1024 * 1024, 800 * 1024 * 1024), "1.46 GB → 800 MB");
  assert.equal(summary.change(undefined, undefined), "", "测不到 RSS 时不写这一段");
  assert.match(
    summary.summary({ freedBytes: 12 * 1024 * 1024, rssBeforeBytes: 1500 * 1024 * 1024, rssAfterBytes: 800 * 1024 * 1024 }),
    /已回收 12 MB JS 堆 · 渲染进程 1\.46 GB → 800 MB/,
  );
  assert.equal(summary.summary({ freedBytes: 5 * 1024 * 1024 }), "已回收 5.0 MB JS 堆");
});

for (const [action, route] of [
  ["codexPlusMemoryDeepReclaim", "/memory/reclaim-deep"],
  ["codexPlusMemoryTerminateOrphans", "/memory/orphans/terminate"],
]) {
  test(`${route} 使用宿主自带的取消按钮，只有确认后才执行`, async () => {
    const run = new Function("host", `${source}
      Object.assign(codexPlusMemoryHost, host);
      codexPlusMemoryState.sample = { groups: { orphans: { processes: [{}] } } };
      return ${action};
    `);
    const calls: string[] = [];
    const questions: unknown[] = [];
    let answer: { value: string } | null = null;
    const invoke = run({
      ask: ({ options }: { options: unknown }) => {
        questions.push(options);
        return answer;
      },
      call: (path: string) => calls.push(path),
    });

    await invoke();
    assert.deepEqual(questions, [[{ value: "yes", label: "继续" }]]);
    assert.deepEqual(calls, []);
    answer = { value: "yes" };
    await invoke();
    assert.deepEqual(calls, [route]);
  });
}
