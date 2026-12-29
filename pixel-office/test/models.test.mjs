import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { modelForRole, modelTrouble, watchModels } from "../server/models.mjs";

const HOOK = fileURLToPath(new URL("../server/agent-model.mjs", import.meta.url));
const hook = (forced, tool_input) => JSON.parse(spawnSync(process.execPath, [HOOK, forced], { input: JSON.stringify({ tool_input }), encoding: "utf8" }).stdout)
  .hookSpecificOutput.updatedInput;

test("a role without a model gets a fitting one", () => {
  assert.deepEqual(["Секретарь", "Технический архитектор", "Cyber Security", "DevOps", "Юрист"].map(modelForRole), ["haiku", "opus", "opus", "sonnet", "sonnet"]);
});

test("the hook keeps the employee's model and the user's choice", () => {
  assert.deepEqual(hook("", { subagent_type: "staff-pm", model: "opus", prompt: "x" }), { subagent_type: "staff-pm", prompt: "x" });
  assert.equal(hook("", { subagent_type: "general-purpose", model: "opus" }).model, "opus");
  assert.equal(hook("haiku", { subagent_type: "general-purpose", model: "opus" }).model, "haiku");
  assert.equal(hook("haiku", { subagent_type: "staff-pm" }).model, undefined);
});

test("work on another model is noticed once", () => {
  const notes = [], says = (model, parent = null, content = []) => ({ type: "assistant", parent_tool_use_id: parent, message: { model, content } });
  const watch = watchModels({ main: "sonnet", sub: i => i.model, onSwitch: t => notes.push(t) });
  const call = (id, model) => ({ type: "tool_use", name: "Agent", id, input: { model } });
  watch(says("claude-sonnet-5-6", null, [call("a", "haiku"), call("b", "opus"), call("c")]));
  watch(says("claude-haiku-5-5", "a"));
  watch(says("claude-haiku-5-5", "c"));                  // nothing was promised
  watch(says("<synthetic>", "b"));
  watch(says("some-gateway-name", "b"));
  assert.deepEqual(notes, []);
  watch(says("claude-sonnet-5-6", "b"));
  watch(says("claude-sonnet-5-6", "b"));
  assert.deepEqual(notes, ["Модель Opus сейчас недоступна, вместо неё работала Sonnet."]);
  watch(says("claude-opus-5-6"));
  assert.equal(notes.length, 2);
});

test("a failure because of the model says what to do", () => {
  assert.match(modelTrouble("model_not_found", "", "opus"), /\/model/);
  assert.match(modelTrouble("rate_limit", "You've hit your limit", "opus"), /лимита \(модель Opus\)/);
  assert.match(modelTrouble("", "API Error: 403 Your plan does not include this model", "haiku"), /Haiku не входит/);
  assert.equal(modelTrouble("", "код 1", "haiku"), "");
});
