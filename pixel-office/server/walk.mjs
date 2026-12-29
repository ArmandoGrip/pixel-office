/**
 * "Send Alina to the lounge for a minute": moving a character is a matter of the
 * picture, so it is done here, without Claude. A message counts as such a request
 * only if every word of it is known below; anything else stays a normal task.
 */
const WORDS = new Set(("и а в во на к ко за с со до там туда здесь пусть пускай мин сек час часа часов пол пс ps чай чаю кофе ей ему им "
  + "она он они его ее их все всех всем всю иди идет идут пошел пошла пошли один одну два две три пять десять пару чуть потом затем "
  + "обратно назад после этого пожалуйста свое свой своем своему себе полчаса").split(" "));
const STEMS = ("позов попрос отправ пошл скаж сход сходи схож пойд зайд погуля прогуля отдох отдых передох перерыв побуд посид поигр сыгр "
  + "попь выпь попей выпей верн возвращ мест стол кабинет комнат зон кухн бильярд пристав телевиз пуф шезлонг немно минут секунд").split(" ");
const NUMBERS = { один: 1, одну: 1, два: 2, две: 2, пару: 2, три: 3, пять: 5, десять: 10 };
const PLACES = [["billiard", /бильярд/], ["game", /пристав|телевиз|(^| )(пс|ps)( |$)|поигр|сыгр/], ["coffee", /кухн|кофе|(^| )ча[йю]( |$)/],
  ["chaise", /шезлонг/], ["pouf", /пуф/], ["", /отдых|отдох|передох|перерыв/]];
const DEFAULT_MS = 5 * 60e3, MAX_MS = 60 * 60e3;

export const plain = s => String(s).toLowerCase().replace(/ё/g, "е");

export function matches(word, member) {
  const name = plain(member.name).split(/\s+/)[0], stem = name.replace(/[аеиоуыэюяйь]$/, "");
  if (stem.length > 1 && word.startsWith(stem) && word.length <= name.length + 2) return true;
  return plain(member.role).split(/[^\p{L}]+/u).some(r => r.length >= 6 && r.slice(0, 6) === word.slice(0, 6));
}

/** -> {ids, kind, ms, back} or null; `self` is the employee the message was written to */
export function parseWalk(text, members, self = null) {
  if (text.length > 200) return null;
  const words = plain(text).match(/[\p{L}\d]+/gu) || [];
  const ids = new Set();
  for (const w of words) {
    if (/^(все|всех|всем)$/.test(w)) { members.forEach(m => ids.add(m.id)); continue; }
    const who = members.filter(m => matches(w, m));
    if (who.length) { who.forEach(m => ids.add(m.id)); continue; }
    if (!WORDS.has(w) && !/^\d{1,3}$/.test(w) && !STEMS.some(s => w.startsWith(s))) return null;
  }
  if (!ids.size && self) ids.add(self);
  if (!ids.size) return null;
  const line = words.join(" "), place = PLACES.find(([, re]) => re.test(line));
  if (!place) return /(^| )(верн|возвращ)/.test(line) ? { ids: [...ids], back: true } : null;

  let ms = DEFAULT_MS;
  const unit = /(?:(\S+) )?(минут|мин|секунд|сек|час)/.exec(line);
  if (/полчаса|пол часа/.test(line)) ms = 30 * 60e3;
  else if (unit) {
    const n = Number(unit[1]) || NUMBERS[unit[1]] || 1;
    ms = n * (unit[2].startsWith("мин") ? 60e3 : unit[2].startsWith("сек") ? 1e3 : 3600e3);
  }
  return { ids: [...ids], kind: place[0], ms: Math.max(5e3, Math.min(MAX_MS, ms)), back: false };
}
