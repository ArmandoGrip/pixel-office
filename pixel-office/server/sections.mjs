/**
 * Closed sections: a department with its own rooms and its own folder in the archive.
 *
 * Only the people of the department and the boss reach that folder. Everybody else gets
 * to read it for one run, when the user's own message asks for it (askedSections).
 * Every section is a separate MCP server, so rights are given by naming its tools; for
 * the subagents of the boss, who all share his servers, section-guard.mjs checks them.
 *
 *  folder: right inside the archive   seats: places in floor.js
 *  role:   whose old saved employees belong here   stem: how the user may call it
 */
export const GENERAL_SEATS = 12;           // eleven workstations and the secretary desk

export const SECTIONS = [
  {
    id: "accounting", title: "Бухгалтерия", folder: "Бухгалтерия", seats: 1, role: /бухгалтер|accountant/i,
    stem: "бухгалтер(?:а|и[июя]|ией|ск\\p{L}*)", example: "посмотри в архиве бухгалтерии",
    about: "акты, счета, договоры, выписки, отчётность",
  },
  {
    id: "marketing", title: "Маркетинг", folder: "Маркетинг", seats: 3, role: /маркетолог|маркетинг|\bsmm\b|реклам|marketing/i,
    stem: "(?:маркетинг(?:а|у|ов\\p{L}*)?|маркетолог(?:а|ов))", example: "посмотри в архиве маркетинга",
    about: "исследования рынка и аудитории, рекламные кампании и их показатели, контент-планы, материалы бренда",
  },
];

export const MAX_TEAM = GENERAL_SEATS + SECTIONS.reduce((n, s) => n + s.seats, 0);
export const sectionById = id => SECTIONS.find(s => s.id === id);
export const seatsOf = id => (id ? sectionById(id)?.seats || 0 : GENERAL_SEATS);

const READ = ["list", "search", "read"], ALL = [...READ, "save", "add_file"];
/** names of the archive tools; server: "archive" for the common part, or the id of a section */
export const toolsOf = (server, readOnly = false) => (readOnly ? READ : ALL).map(t => `mcp__${server}__archive_${t}`);

const same = (a, b) => a.normalize("NFC").toLowerCase() === b.normalize("NFC").toLowerCase();
/** the section whose folder has this name, whatever the case */
export const sectionByFolder = name => SECTIONS.find(s => same(s.folder, name));

const PLACE = "(?:архив|раздел|папк|документ)\\p{L}*", LINK = "(?:\\s+(?:из|в|по|раздел\\p{L}*|архив\\p{L}*|данны\\p{L}*)){0,2}";
const NOT = /(^|\s)(не|без|кроме|нельзя)(\s|$)/;

/**
 * Sections the user's message openly asks to look into: "посмотри в архиве бухгалтерии",
 * "по бухгалтерским документам". Naming the department alone is not enough, and
 * neither is "не трогай архив бухгалтерии".
 */
export function askedSections(text) {
  const clauses = String(text || "").toLowerCase().replace(/ё/g, "е").replace(/["«»'`*_]/g, "").split(/[.,;:!?\n]/);
  return SECTIONS.filter(s => {
    const re = new RegExp(`${PLACE}${LINK}\\s+${s.stem}(?!\\p{L})|(?<!\\p{L})${s.stem}\\s+(?:\\p{L}+\\s+)?${PLACE}`, "u");
    const hits = clauses.filter(c => re.test(c));
    return hits.length > 0 && !hits.some(c => NOT.test(c));
  });
}
