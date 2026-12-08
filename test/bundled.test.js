const test = require("node:test");
const assert = require("node:assert/strict");
const { bundledTmux, pickTmux } = require("../src/lib/bundled");
const { terminalScript } = require("../src/main/runner");

const EXE = "/Applications/Control Room.app/Contents/MacOS/Electron";
const OWN = "/Applications/Control Room.app/Contents/Helpers/tmux";

test("the tmux inside the app sits in Contents/Helpers beside the app's binary", () => {
  assert.equal(bundledTmux(EXE), OWN);
});

test("a tmux the user has wins; the app's own is the last choice", () => {
  const has = (set) => (p) => set.has(p);
  assert.equal(pickTmux(["/opt/homebrew/bin/tmux"], { env: { PATH: "/x" }, execPath: EXE, isFile: has(new Set(["/opt/homebrew/bin/tmux", OWN])) }), "/opt/homebrew/bin/tmux");
  assert.equal(pickTmux(["/opt/homebrew/bin/tmux"], { env: { PATH: "/x" }, execPath: EXE, isFile: has(new Set(["/x/tmux", OWN])) }), "/x/tmux");
  assert.equal(pickTmux(["/opt/homebrew/bin/tmux"], { env: { PATH: "/usr/bin" }, execPath: EXE, isFile: has(new Set([OWN])) }), OWN);
  assert.equal(pickTmux(["/opt/homebrew/bin/tmux"], { env: {}, execPath: EXE, isFile: () => false }), null);
});

test("Terminal attaches with the app's own tmux, its path quoted for the space", () => {
  const a = terminalScript("abcd1234ef", OWN);
  assert.equal(a[3], `do script "exec '${OWN}' -L crrun attach-session -t '=crrun:=run-abcd1234ef'"`);
  assert.throws(() => terminalScript("abcd1234ef", "/a b/tmux'; rm"), /Bad tmux path/);
});
