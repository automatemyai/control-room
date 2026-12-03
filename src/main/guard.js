"use strict";
// Who may answer a prompt: only the app's own window, top frame. No socket, CLI, file or other
// window can reach the answer handler (SPEC Rules: only the user's click approves).

function fromAppWindow(event, win) {
  if (!event || !win || (typeof win.isDestroyed === "function" && win.isDestroyed())) return false;
  const wc = win.webContents;
  if (!wc || event.sender !== wc) return false;
  return !event.senderFrame || event.senderFrame === wc.mainFrame;
}

module.exports = { fromAppWindow };
