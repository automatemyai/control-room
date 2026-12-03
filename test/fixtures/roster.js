"use strict";
// A sample roster for tests (config roster rows): eight lettered lanes and four desk agents, three of them muted.
const ROWS = [
  { key: "A", letter: "A", name: "Data Ingest" },
  { key: "B", letter: "B", name: "Platform & Invoicing" },
  { key: "C", letter: "C", name: "Mail" },
  { key: "D", letter: "D", name: "Leasing & CRM" },
  { key: "E", letter: "E", name: "Accounting" },
  { key: "F", letter: "F", name: "Books" },
  { key: "G", letter: "G", name: "Field Ops" },
  { key: "H", letter: "H", name: "Control Room" },
  { key: "Integrator", name: "Integrator", desk: true },
  { key: "Researcher", name: "Researcher", desk: true, muted: true },
  { key: "Assistant", name: "Assistant", desk: true, muted: true },
  { key: "Fixer", name: "Fixer", desk: true, muted: true },
];
const roster = require("../../src/lib/agents").createRoster(ROWS);
module.exports = { ROWS, roster, AGENTS: roster.agents };
