import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHandoff } from "../server/handoff.mjs";

const team = [["secretary", "Алина", "Секретарь"], ["sysadmin", "Игорь", "Системный администратор"], ["pm", "Дарья", "Project Manager"], ["architect", "Максим", "Технический архитектор"]]
  .map(([id, name, role]) => ({ id, name, role }));

test("a request to pass the work on is recognized", () => {
  for (const [text, id] of [["отдай эту информацию архитектору, пусть положит эти данные в архив", "architect"], ["Передай Дарье", "pm"],
    ["Пожалуйста, передай результат Игорю. Пусть сверит", "sysadmin"], ["пусть архитектор положит это в архив", "architect"],
    ["Пусть Максим сверит с проектом", "architect"], ["перешлите файлы секретарю", "secretary"]]) assert.equal(parseHandoff(text, team), id, text);
});

test("anything else stays a message to the same employee", () => {
  for (const text of ["Что скажет архитектор?", "передай параметр в функцию", "Объясни, как отдать доступ администратору", "отдай Игорю и Дарье",
    "пусть лимит будет больше", "Исправь ошибку. Потом отчитайся, и только после этого передай архитектору"]) assert.equal(parseHandoff(text, team), null, text);
  assert.equal(parseHandoff("передай архитектору", team, "architect"), null);
});
