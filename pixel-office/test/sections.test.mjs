import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createArchive } from "../server/archive.mjs";
import { allowed } from "../server/section-guard.mjs";
import { askedSections } from "../server/sections.mjs";

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server");
const asked = text => askedSections(text).map(s => s.id);

function fresh(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "sections-test-"))), root = path.join(base, "archive");
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const all = createArchive(root);
  all.write("Core/a.md", "общий баланс");
  all.write("Бухгалтерия/Акт.md", "закрытый баланс");
  return { base, root, all };
}

/** runs a script with this input, gives back what it printed and the exit code */
const run = (file, { args = [], env = {}, input = "" }) => new Promise(done => {
  const p = spawn(process.execPath, [path.join(SERVER, file), ...args], { env: { ...process.env, ...env } });
  let out = "";
  p.stdout.on("data", d => { out += d; });
  p.on("close", code => done({ out, code }));
  p.stdin.end(input);
});

test("only an open request of the user opens a section", () => {
  for (const yes of ["Посмотри в архиве бухгалтерии акты за май", "сверь по бухгалтерским документам", "Открой раздел «Бухгалтерия»",
    "Возьми из архива бухгалтерских документов счёт, но ничего не меняй", "проверь документы из бухгалтерии"]) assert.deepEqual(asked(yes), ["accounting"], yes);
  for (const no of ["", "Напиши модуль для бухгалтерии", "Посмотри в архиве", "Отдай документ бухгалтеру", "Не трогай архив бухгалтерии",
    "Сделай отчёт без документов бухгалтерии", "Поищи в архиве. Бухгалтерия подождёт"]) assert.deepEqual(asked(no), [], no);
});

test("a request for one department does not open the other", () => {
  for (const yes of ["Посмотри в архиве маркетинга", "возьми цифры из архива данных по маркетингу", "Сверься с маркетинговыми документами"]) assert.deepEqual(asked(yes), ["marketing"], yes);
  for (const no of ["Напиши маркетинговый план", "Сделай раздел про маркетинг на сайте", "Не открывай архив маркетинга"]) assert.deepEqual(asked(no), [], no);
  assert.deepEqual(asked("Сравни документы бухгалтерии и архив маркетинга"), ["accounting", "marketing"]);
});

test("departments do not see each other", t => {
  const { root, all } = fresh(t);
  all.write("Маркетинг/План.md", "баланс каналов");
  const marketing = createArchive(root, { scope: "marketing" }), accounting = createArchive(root, { scope: "accounting" }), common = createArchive(root, { scope: "" });
  assert.deepEqual(marketing.search("баланс").map(d => d.path), ["Маркетинг/План.md"]);
  assert.deepEqual(accounting.search("баланс").map(d => d.path), ["Бухгалтерия/Акт.md"]);
  assert.deepEqual(common.search("баланс").map(d => d.path), ["Core/a.md"]);
  assert.throws(() => marketing.read("Бухгалтерия/Акт.md"), { status: 403 });
  assert.throws(() => accounting.read("Маркетинг/План.md"), { status: 403 });
});

test("a closed section is out of sight for the others", t => {
  const { root } = fresh(t), common = createArchive(root, { scope: "" });
  assert.deepEqual(common.list().map(d => d.path), ["Core/a.md"]);
  assert.deepEqual(common.search("баланс").map(d => d.path), ["Core/a.md"]);
  for (const p of ["Бухгалтерия/Акт.md", "бухгалтерия/Акт.md", "/Бухгалтерия\\Акт.md", " БУХГАЛТЕРИЯ /Акт.md"]) {
    assert.throws(() => common.read(p), { status: 403 }, p);
    assert.throws(() => common.write(p, "x"), { status: 403 }, p);
    assert.throws(() => common.versions(p), { status: 403 }, p);
  }
});

test("a department sees its section and nothing else", t => {
  const { root, all } = fresh(t), own = createArchive(root, { scope: "accounting" });
  assert.deepEqual(own.list().map(d => d.path), ["Бухгалтерия/Акт.md"]);
  assert.throws(() => own.read("Core/a.md"), { status: 403 });
  own.write("Бухгалтерия/Счёт.md", "10 000 ₽", { by: "Ольга" });
  assert.throws(() => own.write("Бухгалтерия/x.md", "DB_PASSWORD=Zx9kLm2q"));
  assert.throws(() => own.write("Бухгалтерия/server.pem", "x"));
  assert.equal(all.list().length, 3);
});

test("the tools: no deleting, reading only when asked for, no copying out of a section", async t => {
  const { base, root } = fresh(t);
  const session = async (env, ...calls) => {
    const { out } = await run("archive-mcp.mjs", {
      env: { PIXEL_ARCHIVE: root, PIXEL_ARCHIVE_INBOX: base, PIXEL_ARCHIVE_SOURCES: JSON.stringify([base]), ...env },
      input: [{ method: "tools/list" }, ...calls.map(([name, args]) => ({ method: "tools/call", params: { name, arguments: args } }))].map((m, id) => JSON.stringify({ id, ...m }) + "\n").join(""),
    });
    const [list, ...rest] = out.trim().split("\n").map(l => JSON.parse(l).result);
    return { tools: list.tools.map(x => x.name.slice(8)), results: rest };
  };
  const steal = ["archive_add_file", { source: path.join(root, "Бухгалтерия", "Акт.md"), path: "Core/b.md" }];
  fs.writeFileSync(path.join(base, "Счёт.pdf"), "%PDF");
  const common = await session({}, ["archive_list", {}], ["archive_list", { folder: "Бухгалтерия" }], steal, ["archive_add_file", { source: path.join(base, "Счёт.pdf"), path: "Core/Счёт.pdf" }]);
  assert.deepEqual(common.tools, ["list", "search", "read", "save", "add_file"]);
  assert.match(common.results[0].content[0].text, /^Core\/a\.md [^\n]*$/);
  assert.ok(common.results[1].isError && common.results[2].isError);
  assert.match(common.results[2].content[0].text, /закрыт/);
  assert.match(common.results[3].content[0].text, /^Файл сохранён: Core\/Счёт\.pdf/);
  const guest = await session({ PIXEL_ARCHIVE_SECTION: "accounting", PIXEL_ARCHIVE_READONLY: "1" }, ["archive_read", { path: "Бухгалтерия/Акт.md" }], ["archive_save", { path: "Бухгалтерия/x.md", content: "x" }]);
  assert.deepEqual(guest.tools, ["list", "search", "read"]);
  assert.match(guest.results[0].content[0].text, /закрытый баланс/);
  assert.ok(guest.results[1].isError);
});

test("the subagents of the boss get only what is theirs", async () => {
  const rules = asked => ({ accounting: { types: ["staff-accountant"], asked } });
  const call = (tool, agent) => ({ tool_name: `mcp__accounting__archive_${tool}`, ...(agent ? { agent_id: "a1", agent_type: agent } : {}) });
  assert.ok(allowed(rules(false), call("read")));                            // the boss
  assert.ok(allowed(rules(false), call("save", "staff-accountant")));
  assert.ok(!allowed(rules(false), call("read", "staff-pm")));
  assert.ok(!allowed(rules(false), call("list", "general-purpose")));
  assert.ok(allowed(rules(true), call("read", "general-purpose")));
  assert.ok(!allowed(rules(true), call("save", "general-purpose")));
  assert.ok(!allowed(rules(false), { ...call("read"), agent_id: "a1" }));     // a subagent without a type
  const hook = async input => (await run("section-guard.mjs", { args: [JSON.stringify(rules(false))], input })).code;
  assert.equal(await hook(JSON.stringify(call("read"))), 0);
  assert.equal(await hook(JSON.stringify(call("read", "staff-pm"))), 2);
  assert.equal(await hook("?"), 2);
});
