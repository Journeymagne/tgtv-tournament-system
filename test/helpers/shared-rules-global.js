// The pages load these files as classic scripts. Tests that evaluate single
// functions of public/app.js in the global scope need the same globals.
globalThis.KTMatchRules = require("../../public/match-rules");
globalThis.KTTeamTotals = require("../../public/team-totals");
globalThis.KTEntityLinks = require("../../public/entity-links");
