// node --test test/*.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cleanPath, createArchive, hasSecret } from "../server/archive.mjs";

function fresh(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "archive-test-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return { base, archive: createArchive(path.join(base, "archive")) };
}

test("names stay inside the archive", () => {
  for (const bad of ["", "..", "../x.md", "a/../../x.md", ".history/x", "a/.git/config", "C:\\x.md", "a/con.md", "x.md.", "a\0b",
    ".env", "prod.env", ".env.local", "server.pem", "id_rsa", "run.exe", "a/b/c/d/e/f/g.md"]) assert.throws(() => cleanPath(bad), undefined, bad);
  assert.deepEqual(cleanPath("/Core\\Схема базы.md"), ["Core", "Схема базы.md"]);
  assert.deepEqual(cleanPath("environment.md"), ["environment.md"]);
});

test("a document is replaced only by someone who saw its last version", t => {
  const { archive } = fresh(t);
  const one = archive.write("Core/a.md", "один");
  assert.throws(() => archive.write("Core/a.md", "два"), { status: 409 });
  const two = archive.write("Core/a.md", "два", { version: one.version, by: "Игорь" });
  assert.throws(() => archive.write("Core/a.md", "три", { version: one.version }), { status: 409 });
  assert.equal(two.created, false);
  assert.equal(archive.read("Core/a.md").data.toString(), "два");
  assert.equal(archive.list()[0].by, "Игорь");
});

test("replaced and deleted documents come back", t => {
  const { archive } = fresh(t);
  const one = archive.write("a.md", "один");
  archive.write("a.md", "два", { version: one.version });
  archive.restore("a.md", archive.versions("a.md")[0].id);
  assert.equal(archive.read("a.md").data.toString(), "один");
  assert.equal(archive.versions("a.md").length, 2);
  archive.remove("a.md");
  assert.deepEqual(archive.list(), []);
  assert.deepEqual(archive.deleted().map(d => d.path), ["a.md"]);
  archive.restore("a.md", archive.versions("a.md")[0].id);
  assert.equal(archive.read("a.md").data.toString(), "один");
  assert.deepEqual(archive.deleted(), []);
});

test("links do not lead out of the archive", { skip: process.platform === "win32" }, t => {
  const { base, archive } = fresh(t);
  fs.mkdirSync(path.join(base, "secret"));
  fs.writeFileSync(path.join(base, "secret", "x.md"), "тайна");
  fs.symlinkSync(path.join(base, "secret"), path.join(archive.root, "out"));
  assert.deepEqual(archive.list(), []);
  assert.throws(() => archive.read("out/x.md"));
  assert.throws(() => archive.write("out/new.md", "x"));
});

test("passwords and tokens are refused, descriptions are not", t => {
  const { archive } = fresh(t);
  for (const bad of ["-----BEGIN RSA PRIVATE KEY-----", "ghp_" + "a1".repeat(18), "postgres://core:Zx9kLm2q@db:5432/core", "DB_PASSWORD=Zx9kLm2q",
    '"api_key": "a8f3b2c1d4e5"', "Пароль: Qwerty12345", "123456789:" + "Ab3".repeat(12).slice(0, 35)]) assert.equal(hasSecret(bad), true, bad);
  for (const ok of ["Пароль: хранится в Vault", "JWT_SECRET=<значение из .env>", "token: ${GITHUB_TOKEN}", "postgres://user:<пароль>@db/core",
    "password = os.environ['DB_PASSWORD_1']", "Токен: действует 24 часа", "https://example.com:8080/a@b"]) assert.equal(hasSecret(ok), false, ok);
  assert.throws(() => archive.write("a.md", "DB_PASSWORD=Zx9kLm2q"));
  assert.deepEqual(archive.list(), []);
});

test("search finds other forms of a word, in names and in texts", t => {
  const { archive } = fresh(t);
  archive.write("Core/Лимиты.md", "# Лимиты\nРезервирование в service.py");
  archive.write("Nexus/Отчёт.md", "ничего");
  assert.deepEqual(archive.search("резервирования лимитов").map(f => f.path), ["Core/Лимиты.md"]);
  assert.deepEqual(archive.search("отчет").map(f => f.path), ["Nexus/Отчёт.md"]);
  assert.deepEqual(archive.search("нет такого"), []);
});

test("search sees what was changed after the last one", t => {
  const { base, archive } = fresh(t), file = path.join(base, "archive", "a.md");
  fs.writeFileSync(file, "Первая строка\n  Очередь ЗАДАЧ\n");
  assert.deepEqual(archive.search("очередь"), [{ path: "a.md", lines: [{ n: 2, text: "Очередь ЗАДАЧ" }] }]);
  fs.writeFileSync(file, "Совсем другое\n");
  assert.deepEqual(archive.search("очередь"), []);
  assert.equal(archive.search("другое").length, 1);
  fs.rmSync(file);
  assert.deepEqual(archive.search("другое"), []);
});
