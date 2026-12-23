

module.exports = [
  ...require("./faq").routes.filter(route => !route.path.startsWith('/api/faq/moderators'))
];
