

module.exports = [
  ...require("./training").routes.flatMap(route => [route, { ...route, path:route.path.replace('/api/training','/api/knowthykt') }])
];
