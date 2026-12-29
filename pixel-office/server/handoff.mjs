/**
 * "Отдай это архитектору, пусть положит в архив": a message to one employee that asks
 * to pass the work on to a permanent one. Recognized here, because the employee who
 * got the message cannot reach the others.
 */
import { matches, plain } from "./walk.mjs";

const PASS = /^(отдай|передай|перешли|отправь|поручи|перепоручи)(те)?$/;
const LET = /^(пусть|пускай)$/;

/** -> id of the permanent employee, or null; only the first sentence counts */
export function parseHandoff(text, members, self = null) {
  const words = plain(text).trim().split(/[,.;:!?\n—]/).map(s => s.match(/[\p{L}\d-]+/gu) || []);
  // "Игорь, передай ..." and "Пожалуйста, передай ..." begin with an address
  const clause = words.find(w => w.some(x => PASS.test(x) || LET.test(x)));
  if (!clause || (clause !== words[0] && (clause !== words[1] || words[0].length > 2))) return null;
  const verb = clause.findIndex(w => PASS.test(w) || LET.test(w));
  if (verb > 2) return null;
  // whom: right after "пусть", otherwise anyone named in the dative
  const rest = LET.test(clause[verb]) ? clause.slice(verb + 1, verb + 3) : clause.slice(verb + 1).filter(w => /[уюеи]$/.test(w));
  const found = new Set(rest.flatMap(w => members.filter(m => m.id !== self && matches(w, m)).map(m => m.id)));
  return found.size === 1 ? [...found][0] : null;
}
