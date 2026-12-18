(function () {
  const pages = {
    library: {
      path: "/faq", title: "TTS Community FAQ для Kill Team — KT Companion",
      description: "Официальные разъяснения и ответы сообщества по правилам Kill Team, поиск по командам и Code of Conduct."
    },
    info: {
      path: "/faq/info", title: "О справочнике TTS Community FAQ — KT Companion",
      description: "Как пользоваться справочником Kill Team, читать разъяснения сообщества и предлагать вопросы."
    },
    conduct: {
      path: "/faq/conduct", title: "Code of Conduct · Thundergrounds TTS Tournament Series",
      description: "Кодекс поведения участников турниров Thundergrounds по Kill Team в Tabletop Simulator."
    }
  };
  if (typeof module !== "undefined") module.exports = pages;
  else window.KTFaqPages = pages;
})();
