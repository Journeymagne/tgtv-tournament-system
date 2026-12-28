const api = require("./gamelog");
const MAX_BODY = 16384;
module.exports = [
  { method: "GET", path: "/api/gamelog/catalog", handler: api.catalog },
  { method: "GET", path: "/api/gamelog", auth: "user", handler: api.list },
  { method: "GET", path: "/api/gamelog/players", auth: "user", handler: api.players },
  { method: "GET", path: "/api/gamelog/players/:id", auth: "user", handler: api.profile },
  { method: "PUT", path: "/api/gamelog/games/:id/note", auth: "user", tx: true, maxBodyBytes: MAX_BODY, handler: api.note },
  { method: "POST", path: "/api/gamelog/manual", auth: "user", tx: true, maxBodyBytes: MAX_BODY, handler: api.create },
  { method: "PATCH", path: "/api/gamelog/manual/:id", auth: "user", tx: true, maxBodyBytes: MAX_BODY, handler: api.update },
  { method: "DELETE", path: "/api/gamelog/manual/:id", auth: "user", tx: true, maxBodyBytes: 1024, handler: api.remove }
];
