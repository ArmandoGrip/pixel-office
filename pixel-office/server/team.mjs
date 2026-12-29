/**
 * Permanent employees: name, role and instructions, edited on the page and kept
 * in ~/.pixel-office/team.json. The list alone costs nothing: Claude Code starts
 * only when an employee gets a task.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MAX_TEAM = 7;                 // six offices and the desk at the entrance
const LIMITS = { name: 40, role: 60, about: 1500 };

const EXAMPLE = [
  ["secretary", "Алина", "Секретарь", "woman", "Ведёт список дел: собирает задачи и договорённости из файлов и сообщений, делает краткие сводки, отмечает сроки и то, что осталось без ответственного. Подключения к ClickUp пока нет, поэтому о задачах оттуда не догадывается, а говорит, каких данных не хватает."],
  ["sysadmin", "Игорь", "Системный администратор", "man", "Разбирает настройки серверов, Docker, сеть, журналы, резервные копии и права доступа. Команды сам не запускает: даёт готовые команды с пояснением, что они сделают и как откатить. Найденные пароли и ключи целиком не показывает."],
  ["pm", "Дарья", "Project Manager", "woman", "Превращает цель в план: этапы, задачи, зависимости, риски и критерии готовности. Оценки помечает как предварительные, вопросы без ответа выносит отдельным списком."],
  ["architect", "Максим", "Технический архитектор", "man", "Изучает устройство проекта и предлагает решения: границы модулей, данные, интеграции, отказоустойчивость. Сравнивает варианты, рекомендует один и называет его слабые места."],
].map(([id, name, role, look, about]) => ({ id, name, role, look, about }));

const clean = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

export function createTeam(file) {
  let list = EXAMPLE.map(m => ({ ...m }));
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(saved)) list = saved.map(normal).filter(Boolean).slice(0, MAX_TEAM);
  } catch (e) {
    if (e.code !== "ENOENT") console.warn(`[pixel-office] Не удалось прочитать ${file}: ${e.message}`);
  }

  function normal(m) {
    if (!m || typeof m !== "object") return null;
    const out = {
      id: /^[a-z0-9]{1,24}$/.test(m.id) ? m.id : crypto.randomBytes(6).toString("hex"),
      name: clean(m.name, LIMITS.name), role: clean(m.role, LIMITS.role), about: clean(m.about, LIMITS.about), look: m.look === "woman" ? "woman" : "man",
    };
    if (/^[0-9a-f-]{36}$/.test(m.sessionId) && typeof m.folder === "string") {
      out.sessionId = m.sessionId; out.folder = m.folder;
    }
    return out.name && out.role ? out : null;
  }

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  return {
    list: () => list,
    get: id => list.find(m => m.id === id),
    /** replaces the list; the conversation of a kept employee goes on */
    replace(items) {
      const seen = new Set();
      const next = items.map(item => {
        const id = item && item.id;
        const old = list.find(m => m.id === id);
        const m = normal({ ...item, id: old ? old.id : undefined, sessionId: old && old.sessionId, folder: old && old.folder });
        return m && !seen.has(m.id) && seen.add(m.id) ? m : null;
      });
      if (next.includes(null)) return false;
      const before = list;
      list = next;
      try { save(); } catch (e) { list = before; throw e; }
      return true;
    },
    remember(id, sessionId, folder) {
      const m = list.find(x => x.id === id);
      if (!m) return;
      m.sessionId = sessionId; m.folder = folder;
      try { save(); } catch (e) { console.warn("[pixel-office] team:", e.message); }
    },
  };
}
