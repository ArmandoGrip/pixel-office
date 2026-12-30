/**
 * Permanent employees: name, role, model and instructions, edited on the page and kept
 * in ~/.pixel-office/team.json. The list alone costs nothing: Claude Code starts
 * only when an employee gets a task.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isModel, modelForRole } from "./models.mjs";
import { MAX_TEAM, sectionById, SECTIONS, seatsOf } from "./sections.mjs";

export { MAX_TEAM };
export const MAX_PROJECTS = 8, MAX_PROJECT_AGENTS = 12;
const validId = id => typeof id === "string" && /^[a-z0-9]{1,24}$/.test(id);
const color = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
const LIMITS = { name: 40, role: 60, about: 1500 };

const EXAMPLE = [
  ["secretary", "Алина", "Секретарь", "woman", "Ведёт список дел: собирает задачи и договорённости из файлов и сообщений, делает краткие сводки, отмечает сроки и то, что осталось без ответственного. Ведёт локальный реестр ClickUp и записки шефу через интерфейс офиса. В диалог модели реестр и токен не передаются; для анализа отдельной задачи нужен разрешённый контекст пользователя."],
  ["sysadmin", "Игорь", "Системный администратор", "man", "Разбирает настройки серверов, Docker, сеть, журналы, резервные копии и права доступа. Команды сам не запускает: даёт готовые команды с пояснением, что они сделают и как откатить. Найденные пароли и ключи целиком не показывает."],
  ["pm", "Дарья", "Project Manager", "woman", "Превращает цель в план: этапы, задачи, зависимости, риски и критерии готовности. Оценки помечает как предварительные, вопросы без ответа выносит отдельным списком."],
  ["architect", "Максим", "Технический архитектор", "man", "Изучает устройство проекта и предлагает решения: границы модулей, данные, интеграции, отказоустойчивость. Сравнивает варианты, рекомендует один и называет его слабые места."],
  ["devops", "Тимур", "DevOps", "man", "Разбирает сборку и выкладку: CI/CD, Dockerfile и compose, окружения, переменные, мониторинг и откат. Готовит файлы конфигурации и пошаговый план выкладки. Команды сам не запускает и ничего не выкладывает: пишет, что выполнить, как проверить и как вернуть назад."],
  ["security", "Елена", "Cyber Security", "woman", "Проверяет код и настройки на уязвимости: доступы и роли, проверку входных данных, утечки секретов, зависимости, журналы. Для каждой находки называет файл, риск, условия, при которых она опасна, и исправление. Подтверждённое отделяет от предположений. Найденные пароли и ключи целиком не показывает."],
  ["analyst", "Роман", "Аналитик", "man", "Разбирает данные и требования: выгрузки, отчёты, журналы, описания процессов. Считает показатели, ищет закономерности и отклонения, сравнивает периоды и варианты. К каждому выводу указывает источник и способ расчёта, факты отделяет от предположений, а при нехватке данных говорит, каких именно. Запросы к базе сам не выполняет: готовит SQL с пояснением, что он покажет."],
  ["accountant", "Ольга", "Бухгалтер", "woman", "Разбирает первичные документы: счета, акты, накладные, договоры, выписки. Сверяет суммы, даты и реквизиты, сводит доходы и расходы в таблицы, следит за сроками оплаты и отчётности. К каждой сумме указывает документ, из которого она взята, расхождения и недостающие документы выносит отдельным списком. Платежи и отчётность сам не отправляет. Нормы и ставки налогов помечает как требующие проверки на сегодняшний день.", "accounting"],
  ["marketer", "Виктория", "Маркетолог", "woman", "Ведёт стратегию отдела: рынок, конкуренты, аудитория, позиционирование, план продвижения. Предлагает гипотезы, для каждой называет цель, показатель и способ проверки. Данные о рынке берёт из приложенных материалов и архива отдела и указывает источник, цифр не придумывает.", "marketing"],
  ["content", "Артём", "Контент и SMM", "man", "Готовит контент-планы, посты, рассылки, тексты для сайта и сценарии роликов под аудиторию и площадку. Держит единый тон бренда, к текстам предлагает два-три варианта заголовка. Сам ничего не публикует: отдаёт готовые материалы и график выхода.", "marketing"],
  ["ads", "Полина", "Реклама и трафик", "woman", "Планирует рекламные кампании и разбирает их результаты: каналы, бюджет, объявления, CTR, CPA, ROMI, воронка. Показывает, как посчитан каждый показатель, сравнивает каналы и предлагает, что усилить, а что остановить. Кампании сама не запускает и бюджет не тратит.", "marketing"],
  ["qa", "Кирилл", "QA", "man", "Готовит тест-планы, проверяет требования и регрессии, фиксирует воспроизводимые дефекты, окружение, шаги, ожидаемый и фактический результат и приоритет. Отделяет воспроизведение от гипотезы. Использует синтетические данные и разрешённые тестовые окружения; не запускает реальные платежи и не меняет прод."],
  ["designer", "Мила", "UX/UI дизайнер", "woman", "Прорабатывает пользовательские сценарии, интерфейсы, доступность, состояния и дизайн-систему. Предлагает макеты и варианты на основе разрешённых материалов, объясняет решения. Не публикует и не изменяет внешние проекты без явного задания."],
  ["support", "Лев", "Support", "man", "Разбирает обращения из предоставленного контекста, уточняет проблему, готовит короткие ответы, инструкции и эскалации для человека. Не пишет игрокам сам, не меняет ID, балансы, доступ и статус заявок. Не запрашивает и не раскрывает пароли, данные карт и лишние персональные сведения."],
  ["aml", "Надежда", "AML", "woman", "Анализирует только разрешённые, по возможности обезличенные данные по операциям и рискам. Выделяет аномалии с доказательствами, возможные ложные срабатывания и вопросы для проверки человеком. Не принимает решения о блокировке, верификации или переводе денег, не меняет данные игроков и не выдаёт предварительную оценку за юридическое заключение."],
  ["archivist", "Марк", "Архивариус", "man", "Ведёт общий архив и помогает структурировать документацию. Шкафы проектов создаёт и привязывает только человек через локальный интерфейс. Не запрашивает доступ к чужим проектным или закрытым документам, не пересылает секреты, не меняет права доступа и не удаляет файлы."],

].map(([id, name, role, look, about, section = ""]) => ({ id, name, role, look, about, section, model: modelForRole(role) }));

/* Sample employees added after the first release. A saved team gets each of them
   once; whoever is removed on the page stays removed. */
const ADDED = { devops: /dev\s*-?ops|девопс/i, security: /security|кибер|безопасност/i, analyst: /аналитик|analyst/i, accountant: /бухгалтер|accountant/i,
  marketer: /маркетолог|маркетинг|marketing/i, content: /smm|контент/i, ads: /реклам|трафик|таргет/i, qa: /\bqa\b|тестиров|tester|quality assurance/i, designer: /дизайн|designer|\bux\b|\bui\b/i, support: /саппорт|support|поддержк|helpdesk/i, aml: /\baml\b|амл|финмониторинг|финансовый мониторинг|антиотмыв/i, archivist:/архивариус|архивист|делопроизвод|records manager|archivist/i };

const clean = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

export function createTeam(file) {
  let list = EXAMPLE.map(m => ({ ...m }));
  let projects = [];
  let known = EXAMPLE.map(m => m.id);        // sample employees this team has been offered
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    // the first releases saved a bare list
    const items = Array.isArray(saved) ? saved : saved && saved.team;
    if (Array.isArray(items)) {
      const savedProjects = Array.isArray(saved.projects) ? saved.projects : [];
      projects = savedProjects.slice(0, MAX_PROJECTS).map(p => ({
        id: validId(p?.id) ? p.id : "", name: clean(p?.name, 60), color: color(p?.color),
      })).filter((p, i, all) => p.id && p.name && p.color && all.findIndex(x => x.id === p.id) === i);
      const common = items.filter(m => !m?.projectId).map(normal).filter(Boolean);
      list = seated(common);
      for (const project of projects) {
        const members = items.filter(m => m?.projectId === project.id).map(normal).filter(Boolean);
        const lead = members.find(m => m.projectLead);
        if (!lead) continue;
        const employees = members.filter(m => !m.projectLead).slice(0, MAX_PROJECT_AGENTS);
        for (const member of [lead, ...employees]) if (!list.some(m => m.id === member.id)) list.push(member);
      }
      projects = projects.filter(p => list.some(m => m.projectId === p.id && m.projectLead));
      known = Array.isArray(saved.known) ? saved.known.filter(id => typeof id === "string") : known.filter(id => !ADDED[id]);
      welcome();
    }
  } catch (e) {
    if (e.code !== "ENOENT") console.warn(`[pixel-office] Не удалось прочитать ${file}: ${e.message}`);
  }

  function hasRoom(people, section) { return people.filter(m => !m.projectId && m.section === section).length < seatsOf(section); }

  /** teams saved before the sections: whoever has the role gets the room, if it is free */
  function seated(people) {
    const out = [];
    for (const m of people) {
      const wish = m.section ?? (SECTIONS.find(s => s.role.test(m.role))?.id || "");
      const section = [wish, "", ...SECTIONS.map(s => s.id)].find(s => hasRoom(out, s));
      if (section === undefined) { console.warn(`[pixel-office] В офисе нет места для «${m.name}»: всего мест ${MAX_TEAM}.`); continue; }
      out.push({ ...m, section });
    }
    return out;
  }

  function welcome() {
    for (const m of EXAMPLE) {
      if (known.includes(m.id)) continue;
      if (!list.some(x => !x.projectId && (x.id === m.id || ADDED[m.id]?.test(x.role)))) {
        if (!hasRoom(list, m.section)) {
          console.warn(`[pixel-office] Для сотрудника «${m.role}» нет свободного кабинета. Уберите кого-нибудь в окне «Команда» и перезапустите сервер.`);
          continue;
        }
        list.push({ ...m });
      }
      known.push(m.id);
    }
  }

  function normal(m) {
    if (!m || typeof m !== "object") return null;
    const out = {
      id: validId(m.id) ? m.id : crypto.randomBytes(6).toString("hex"),
      name: clean(m.name, LIMITS.name), role: clean(m.role, LIMITS.role), about: clean(m.about, LIMITS.about), look: m.look === "woman" ? "woman" : "man",
    };
    if (validId(m.projectId) && projects.some(p => p.id === m.projectId)) {
      out.projectId = m.projectId;
      out.projectLead = m.projectLead === true;
      out.shirtColor = color(m.shirtColor) || projects.find(p => p.id === m.projectId).color;
      out.section = ""; // a project is not a closed archive department
    } else if (m.section === "" || sectionById(m.section)) out.section = m.section;
    out.model = isModel(m.model) ? m.model : modelForRole(out.role);   // teams saved before the choice have none
    if (/^[0-9a-f-]{36}$/.test(m.sessionId) && typeof m.folder === "string") {
      out.sessionId = m.sessionId; out.folder = m.folder;
    }
    return out.name && out.role ? out : null;
  }

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ known, team: list, projects }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  return {
    list: () => list,
    get: id => list.find(m => m.id === id),
    projects: () => projects.map(p => ({ ...p, count: list.filter(m => m.projectId === p.id && !m.projectLead).length })),
    project: id => projects.find(p => p.id === id),
    members: id => list.filter(m => id ? m.projectId === id : !m.projectId),
    /** Create a room plus its lead and a team of real, idle employees. No Claude calls. */
    createProject(input) {
      if (!input || typeof input !== "object") throw new Error("Неверные настройки проекта");
      const name = clean(input.name, 60), leadName = clean(input.leadName, LIMITS.name), shirtColor = color(input.color);
      const count = input.count;
      if (!name || !leadName || !shirtColor || !Number.isInteger(count) || count < 1 || count > MAX_PROJECT_AGENTS)
        throw new Error("Нужны название, имя руководителя, цвет и от 1 до 12 агентов");
      if (projects.length >= MAX_PROJECTS) throw new Error("Не больше 8 проектных комнат");
      if (projects.some(p => p.name.toLocaleLowerCase() === name.toLocaleLowerCase()))
        throw new Error("Проект с таким названием уже есть");
      const id = crypto.randomBytes(8).toString("hex"), project = { id, name, color: shirtColor };
      const member = (name, role, about, projectLead, look = "man") => ({
        id: crypto.randomBytes(8).toString("hex"), name, role, about, look, section: "",
        model: modelForRole(role), projectId: id, projectLead, shirtColor,
      });
      const lead = member(leadName, "Руководитель проекта", "Координирует работу проекта, составляет план, распределяет ответственность и проверяет результаты; сам не запускает других агентов.", true);
      const employees = Array.from({ length: count }, (_, i) =>
        member(`Агент ${i + 1}`, "Исполнитель проекта", "Выполняет порученную часть задачи проекта, проверяет результат и сообщает о блокерах.", false, i % 2 ? "woman" : "man"));
      const previous = list, previousProjects = projects;
      list = [...list, lead, ...employees]; projects = [...projects, project];
      try { save(); } catch (e) { list = previous; projects = previousProjects; throw e; }
      return { ...project, count };
    },
    /** Change room name and lead name; set a common or individual shirt colour. Never remove conversations. */
    editProject(id, input) {
      const project = projects.find(p => p.id === id);
      if (!project || !input || typeof input !== "object") throw new Error("Проект не найден");
      const name = clean(input.name, 60), leadName = clean(input.leadName, LIMITS.name), shirtColor = color(input.color);
      if (!name || !leadName || !shirtColor) throw new Error("Нужны название, имя руководителя и цвет");
      if (projects.some(p => p.id !== id && p.name.toLocaleLowerCase() === name.toLocaleLowerCase()))
        throw new Error("Проект с таким названием уже есть");
      const members = list.filter(m => m.projectId === id);
      const edits = input.members;
      if (!Array.isArray(edits) || edits.length !== members.length || new Set(edits.map(m => m?.id)).size !== members.length)
        throw new Error("Обновите список сотрудников проекта");
      const changed = new Map(edits.map(m => [m?.id, { name: clean(m?.name, LIMITS.name), role: clean(m?.role, LIMITS.role), shirtColor: color(m?.shirtColor) }]));
      if (members.some(m => !changed.get(m.id)?.name || !changed.get(m.id)?.role || !changed.get(m.id)?.shirtColor))
        throw new Error("У каждого сотрудника должны быть имя, роль и цвет");
      const previous = list, previousProjects = projects;
      list = list.map(m => m.projectId !== id ? m : { ...m, ...changed.get(m.id), ...(m.projectLead ? { name: leadName, role: "Руководитель проекта" } : {}) });
      projects = projects.map(p => p.id === id ? { ...p, name, color: shirtColor } : p);
      try { save(); } catch (e) { list = previous; projects = previousProjects; throw e; }
      return { ...projects.find(p => p.id === id), count: members.length - 1 };
    },
    /** Remove the live room and its roster only. Existing history, transcripts,
        project files and copies remain untouched. Commit roster and room together. */
    removeProject(id, confirmedName) {
      const project=projects.find(p=>p.id===id);
      if(!project)throw new Error("Проект не найден");
      if(typeof confirmedName!=="string"||confirmedName!==project.name)throw new Error("Название проекта изменилось или не совпадает. Подтвердите заново.");
      const members=list.filter(m=>m.projectId===id);
      const previous=list,previousProjects=projects;
      list=list.filter(m=>m.projectId!==id);
      projects=projects.filter(p=>p.id!==id);
      try{save();}catch(e){list=previous;projects=previousProjects;throw e;}
      return {...project,removed:members.length};
    },
    /** the section with more people than places, "" for the common office, or null */
    crowded(items) {
      const people = items.filter(i => !this.get(i?.id)?.projectId).map(i => ({ section: i?.section ?? list.find(m => m.id === i?.id)?.section ?? "" }));
      return ["", ...SECTIONS.map(s => s.id)].find(s => people.filter(p => p.section === s).length > seatsOf(s)) ?? null;
    },
    /** replaces the list; the conversation of a kept employee goes on */
    replace(items) {
      const seen = new Set();
      const next = items.map(item => {
        const id = item && item.id;
        const old = list.find(m => m.id === id && !m.projectId);
        const m = normal({ ...item, projectId: undefined, id: old ? old.id : undefined, model: (item && item.model) || (old && old.model), section: item?.section ?? old?.section ?? "", sessionId: old && old.sessionId, folder: old && old.folder });
        return m && !seen.has(m.id) && seen.add(m.id) ? m : null;
      });
      if (next.includes(null)) return false;
      const before = list;
      list = [...next, ...before.filter(m => m.projectId)];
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
