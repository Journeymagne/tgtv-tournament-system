const { readLog } = require("../api/gamelog");
const msg = require("./messages");

const LAST_GAMES = 5;
const LETTERS = { wins: "W", draws: "D", losses: "L" };
const esc = value => msg.short(value, 60).replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[char]));

// One message with the record and the latest games. Adding a game needs a form
// with many fields, so that button opens the Mini App, or the website when
// the Mini App is not configured.
async function screen(client, userId, locale) {
  return render(await readLog(client, userId), locale);
}

function render(log, locale) {
  const t = (ru, en) => msg.choose(locale, ru, en), { statistics } = log;
  const number = value => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
  const day = game => game.playedAt && new Date(game.playedAt).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Yerevan" });
  const lines = ["🔶 <b>KT COMPANION</b>", "", `<b>${t("История игр", "Game history")}</b>`];
  if (statistics.games) {
    lines.push(`${t("Игр", "Games")}: ${statistics.games} · W-D-L: ${statistics.wins}-${statistics.draws}-${statistics.losses} · ` +
      `${t("Побед", "Win rate")}: ${Math.round(statistics.wins / statistics.games * 100)}%`);
    if (statistics.score.games) lines.push(`${t("Средний счёт", "Average score")}: ${number(statistics.score.own)} : ${number(statistics.score.opponent)}`);
    lines.push("", `<b>${t("Последние игры", "Latest games")}</b>`);
    for (const game of log.games.slice(0, LAST_GAMES)) {
      const score = game.own.total == null || game.other.total == null ? "" : ` ${game.own.total}:${game.other.total}`;
      const unknown = t("команда не записана", "team not recorded");
      const opponent = game.opponent.name || t("соперник без имени", "opponent without a name");
      // A game added without teams is named after the opponent.
      const teamless = game.source === "manual" && !game.team && !game.opponentTeam;
      lines.push("", `<b>${LETTERS[game.outcome]}${score}</b> · ${teamless ? esc(opponent) : `${esc(game.team || unknown)} — ${esc(game.opponentTeam || unknown)}`}`,
        [game.playedAt && esc(day(game)), !teamless && esc(opponent), game.tournament && esc(game.tournament.name)].filter(Boolean).join(" · "));
    }
  } else {
    lines.push(t("В истории пока нет игр. Турнирные игры и челленджи появятся здесь сами, остальные можно записать.",
      "No games yet. Tournament games and challenges will appear here on their own. You can add the rest."));
  }
  return { text: lines.join("\n"), parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: [
    [msg.appButton(t("Записать игру", "Add a game"), "#/games/add")],
    [msg.appButton(t("Открыть историю игр", "Open game history"), "#/games")]
  ] } };
}

module.exports = { screen, render };
