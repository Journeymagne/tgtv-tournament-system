const notifications = require("./notifications");

module.exports = [
  { method: "GET", path: "/api/notifications", handler: notifications.list, auth: "user", tx: true },
  { method: "POST", path: "/api/notifications/read", handler: notifications.markRead, auth: "user", tx: true }
];
