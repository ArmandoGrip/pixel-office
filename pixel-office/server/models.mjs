/**
 * Which Claude model does which work.
 *
 * The names are Claude Code's own aliases, so a new version of a model needs no
 * change here. When a model is not available, Claude Code goes on with the first
 * one of FALLBACK that is; `watchModels` notices that and tells the user.
 */
export const MODELS = { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus" };
export const DEFAULT_MODEL = "sonnet";
export const FALLBACK = "sonnet,opus,haiku";

export const isModel = m => typeof m === "string" && Object.hasOwn(MODELS, m);

/* For employees saved before there was a choice, and those without a valid one. */
const BY_ROLE = [
  ["haiku", /секретар|помощни|ассистент|secretary|assistant/i],
  ["opus", /архитект|architect|security|кибер|безопасност/i],
];
export const modelForRole = role => BY_ROLE.find(([, re]) => re.test(role))?.[0] || DEFAULT_MODEL;

/** what the boss is told; Claude Code otherwise advises against a costlier model than its own */
export const modelsHint = forced => (forced ? `
Модель для временных субагентов пользователь уже выбрал сам, поле model в Agent не заполняй.` : `
Каждому временному субагенту указывай в Agent поле model по сложности его части. Так просит пользователь, в том числе когда нужна модель дороже твоей:
- haiku: простое, где думать почти не надо. Найти файлы, составить список, коротко пересказать.
- sonnet: основная работа. Код, правки, документация, обычный разбор.
- opus: только сложное. Архитектура, безопасность, запутанные ошибки.
Если сомневаешься между двумя, бери меньшую. Когда результат слабый, повтори эту часть на модели старше.`) + `
Для сотрудников staff- поле model не заполняй: их модель задана.`;

const familyOf = id => Object.keys(MODELS).find(m => String(id).toLowerCase().includes(m));

/**
 * Feed it the records of one run; `onSwitch(text)` is called when somebody works on
 * another model than meant.
 *  main: the model of the run itself; sub(input) -> model meant for an Agent call, or undefined
 */
export function watchModels({ main, sub, onSwitch }) {
  const wanted = new Map([[null, main]]), said = new Set();
  return r => {
    const m = r.type === "assistant" && r.message;
    if (!m) return;
    for (const c of Array.isArray(m.content) ? m.content : []) {
      if (c.type === "tool_use" && c.name === "Agent") wanted.set(c.id, sub(c.input || {}));
    }
    const want = wanted.get(r.parent_tool_use_id || null), got = familyOf(m.model);
    if (!isModel(want) || !got || got === want || said.has(want + got)) return;
    said.add(want + got);
    onSwitch(`Модель ${MODELS[want]} сейчас недоступна, вместо неё работала ${MODELS[got]}.`);
  };
}

/** what to do about a run that failed because of its model, or "" */
export function modelTrouble(kind, text, model) {
  const name = MODELS[model] || "Claude";
  if (kind === "model_not_found" || /issue with the selected model/i.test(text)) {
    return "Ни одна из моделей Haiku, Sonnet и Opus не доступна вашему аккаунту. Проверьте тариф и вход: запустите claude в терминале и наберите /model";
  }
  if (kind === "rate_limit" || /\b429\b|(usage|session|weekly|opus|sonnet) limit/i.test(text)) {
    return `Claude не принял запрос из-за лимита (модель ${name}). Подождите, пока он обновится. Если закончился лимит только этой модели, дайте задачу ещё раз с другой`;
  }
  if (/\b403\b/.test(text)) {
    return `Claude отказал в доступе. Возможно, модель ${name} не входит в ваш тариф: дайте задачу ещё раз с другой моделью`;
  }
  return "";
}
