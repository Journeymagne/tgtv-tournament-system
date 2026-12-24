// The pages load match-rules.js as a classic script. Tests that evaluate single
// functions of public/app.js in the global scope need the same global.
globalThis.KTMatchRules = require("../../public/match-rules");
