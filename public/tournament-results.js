(function (root, factory) {
  const api = factory(typeof module === 'object' && module.exports ? require('./entity-links') : root.KTEntityLinks);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TGTVTournamentResults = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (links) {
  'use strict';
  const defaultIndividualTiebreakers = Object.freeze(['head_to_head', 'strength_of_schedule', 'total_vp', 'vp_diff']);
  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const signed = value => number(value) > 0 ? `+${number(value)}` : String(number(value));
  const record = row => `${number(row.wins)} / ${number(row.draws)} / ${number(row.losses)}`;
  const initial = name => Array.from(String(name).trim())[0]?.toUpperCase() || '?';
  function logoSource(value) {
    return typeof value === 'string' && (/^\/api\/(?:team|roster)-logos\/\d+(?:\?v=[a-z0-9_-]+)?$/i.test(value)
      || /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/]+={0,2}$/i.test(value)) ? value : null;
  }

  function isReady(data = {}) {
    const tournament = data.tournament || {}, rounds = data.rounds || [];
    if (tournament.status !== 'in_progress' || tournament.roundDraft || !rounds.length) return false;
    const matches = data.teamMatches ?? data.matches ?? rounds.flatMap(round => round.matches || []);
    if (!matches.length || matches.some(match => tournament.participantMode === 'team' ? match.phase !== 'completed' : match.status !== 'completed')) return false;
    if (rounds.some(round => round.status !== 'completed' || !(round.matches || matches.filter(match => match.roundId === round.id)).length)) return false;
    if (tournament.format === 'swiss') {
      const count = Number(tournament.swissRoundCount);
      if (!Number.isSafeInteger(count) || count < 1 || rounds.length !== count) return false;
      const numbers = new Set(rounds.map(round => Number(round.roundNumber)));
      for (let n = 1; n <= count; n++) if (!numbers.has(n)) return false;
    }
    return true;
  }

  function standingsParticipants(data) {
    return new Map([...(data.participants || []), ...(data.removedParticipants || [])].map(p => [Number(p.id), p]));
  }

  function buildModel(data = {}) {
    const tournament = data.tournament || {};
    const published = tournament.finalResults ?? data.finalResults;
    if (tournament.status !== 'completed' || !Array.isArray(published) || !published.length) return null;
    const team = tournament.participantMode === 'team';
    const entities = team ? new Map((data.rosters || []).map(r => [Number(r.id), r])) : standingsParticipants(data);
    const all = [...published].sort((a, b) => number(a.rank) - number(b.rank));
    // A tie on the podium can extend past the ten rows shown in the table.
    const ranked = all.filter((row, index) => index < 10 || number(row.rank) <= 3).map(row => {
      const id = Number(team ? row.rosterId : row.participantId), entity = entities.get(id) || {};
      const teamName = entity.team?.name || entity.teamNameSnapshot || entity.name || '';
      const logo = team
        ? logoSource(entity.team && Object.hasOwn(entity.team, 'logoData') ? entity.team.logoData : entity.teamLogoSnapshot)
        : /^\/api\/users\/\d+\/avatar(?:\?v=[a-z0-9_-]+)?$/i.test(entity.user?.avatarUrl) ? entity.user.avatarUrl : null;
      const members = team ? (entity.members || []).filter(member => !member.endedAt && (member.displayNameSnapshot || member.name)) : [];
      return { id, rank: number(row.rank), removed: !team && entity.status === 'removed',
        href: team ? (Number.isSafeInteger(id) && id > 0 && entity.id ? '/tournament#/rosters/' + id : '') : links.playerPath(entity),
        name: entity.name || entity.displayName || entity.displayNameSnapshot || entity.teamNameSnapshot || '',
        logo, initials: team ? teamName.slice(0, 2).toUpperCase() || '?' : initial(entity.displayName || entity.displayNameSnapshot || entity.name),
        members: members.map(member => member.displayNameSnapshot || member.name),
        memberHrefs: members.map(links.playerPath),
        tp: number(team ? row.teamTournamentPoints : row.matchPoints), gp: number(team ? row.teamGamePoints : row.totalVp),
        showGp: !team || tournament.pairingType !== 'sword_shield_classic',
        wins: number(row.wins), draws: number(row.draws), losses: number(row.losses) };
    });
    const entries = ranked.slice(0, 10);
    const podium = [1, 2, 3].map(place => ranked.filter(row => row.rank === place)).filter(group => group.length);
    const personalWinners = team ? (data.individualStandings || []).filter(row => number(row.rank) === 1 && number(row.gamesPlayed) + number(row.byes) > 0)
      .map(row => ({ name: row.name || '', href: links.playerPath(row), rosters: (row.rosterNames || []).join(' · '), tp: number(row.matchPoints), gp: number(row.totalGp), diff: number(row.gpDiff) })) : [];
    return { name: tournament.name || '', slug: tournament.slug || String(tournament.id || 'tournament'), team, entries, personalWinners,
      podium, sharedPodium: podium.some(group => group.length > 1),
      entryCount: all.length, playerCount: team ? (data.individualStandings || []).length : all.length,
      roundCount: (data.rounds || []).filter(round => round.status === 'completed').length,
      season: String(tournament.seasonId || ''), venue: tournament.venueMode || '', completedAt: tournament.completedAt,
      startsAt: tournament.startsAt, showGp: entries[0]?.showGp !== false };
  }

  const trophy = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M8 3h8v7a4 4 0 0 1-8 0V3Zm0 2H4v4a4 4 0 0 0 4 4m8-8h4v4a4 4 0 0 1-4 4M12 14v5m-4 2h8"/></svg>';
  const star = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="m12 2 3 6.2 6.8 1-4.9 4.7 1.2 6.8-6.1-3.2-6.1 3.2 1.2-6.8L2.2 9.2l6.8-1L12 2Z"/></svg>';
  function label(row, t) { return row.name || t('results.unknown'); }
  function medalLabel(row, t) {
    return t(row.rank === 1 ? 'results.champions' : row.rank === 2 ? 'results.silver' : 'results.bronze');
  }
  function formatDate(value, locale) {
    if (!value || !Number.isFinite(Date.parse(value))) return '';
    return new Intl.DateTimeFormat(locale || 'ru', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value)).replace(/\s*г\.$/, '');
  }
  function metadata(model, locale) {
    return [formatDate(model.startsAt, locale), model.venue === 'irl' ? 'IRL' : model.venue === 'tts' ? 'Tabletop Simulator' : '', model.season].filter(Boolean).join(' · ');
  }
  function render(data, { t, locale = 'ru' } = {}) {
    const model = buildModel(data);
    if (!model) return '';
    const gpLabel = model.team ? 'GP' : 'VP';
    const link = (href, name) => href
      ? `<a class="text-link-button entity-link" href="${escape(href)}" data-app-link data-app-route>${escape(name)}</a>` : escape(name);
    const name = row => {
      const text = link(row.href, label(row, t));
      return row.removed ? `<s title="${escape(t('tournaments.participant.status.removed'))}">${text}</s>` : text;
    };
    const avatar = row => {
      const image = row.logo ? `<img src="${escape(row.logo)}" alt="" decoding="async">` : escape(row.initials);
      return row.href
        ? `<a class="tournament-result-avatar" href="${escape(row.href)}" data-app-link data-app-route aria-label="${escape(label(row, t))}" tabindex="-1">${image}</a>`
        : `<span class="tournament-result-avatar" aria-hidden="true">${image}</span>`;
    };
    const card = row => `<section class="tournament-result-card ${row.rank === 1 && !model.sharedPodium ? 'tournament-result-champion' : 'tournament-result-runner'}${row.rank === 1 ? ' is-champion' : ''}">
      <div class="tournament-result-card-heading"><span>${row.rank === 1 ? trophy : ''}${escape(medalLabel(row, t))}</span><strong>${row.tp} TP</strong></div>
      <span class="tournament-result-watermark" aria-hidden="true">${String(row.rank).padStart(2, '0')}</span>
      ${avatar(row)}<h3>${name(row)}</h3>
      ${row.rank === 1 && row.members.length ? `<p class="tournament-result-members">${row.members.map((member, i) => link(row.memberHrefs[i], member)).join(' · ')}</p>` : ''}
      <div class="tournament-result-card-footer"><span>${record(row)}</span>${row.showGp ? `<strong>${row.gp} ${gpLabel}</strong>` : ''}</div>
    </section>`;
    const table = rows => `<div class="tournament-result-table-wrap" data-table-viewport><table class="tournament-result-table"><caption class="visually-hidden">${escape(t(model.team ? 'results.topTeams' : 'results.topPlayers'))}</caption><thead><tr><th scope="col">#</th><th scope="col">${escape(t(model.team ? 'results.roster' : 'results.player'))}</th><th scope="col">TP</th>${model.showGp ? `<th scope="col">${gpLabel}</th>` : ''}<th scope="col">${escape(t('results.wdl'))}</th></tr></thead><tbody>${rows.map(row => `<tr data-result-entry="${row.id}" class="${row.rank === 1 ? 'is-champion' : ''}"><td>${String(row.rank).padStart(2, '0')}</td><th scope="row">${model.team ? "" : avatar(row)}${name(row)}</th><td>${row.tp}</td>${model.showGp ? `<td>${row.gp}</td>` : ''}<td>${record(row)}</td></tr>`).join('')}</tbody></table></div>`;
    const podium = model.sharedPodium
      ? model.podium.map(group => `<div class="tournament-result-place">${group.map(card).join('')}</div>`).join('')
      : `${card(model.entries[0])}<div class="tournament-result-runners">${model.podium.flat().slice(1).map(card).join('')}</div>`;
    const winners = model.personalWinners;
    return `<section class="tournament-results" aria-label="${escape(t('results.title'))}">
      <div class="tournament-results-toolbar"><span class="status completed">${escape(t('results.completed'))}</span><button type="button" class="primary-button" data-tournament-results-download>${escape(t('results.download'))}</button></div>
      <p class="tournament-result-eyebrow">${escape(t('results.final'))}</p><h2>${escape(t('results.title'))}</h2>
      <h3 class="tournament-result-event-name">${escape(model.name)}</h3><p class="tournament-result-meta">${escape(metadata(model, locale))}</p>
      <div class="tournament-result-podium">${podium}</div>
      ${winners.length ? `<section class="tournament-result-card tournament-result-personal">${star}<div><p class="tournament-result-eyebrow">${escape(t('results.personalWinner'))}</p><h3>${winners.map(name).join(' · ')}</h3><p class="tournament-result-meta">${escape([...new Set(winners.map(row => row.rosters).filter(Boolean))].join(' · '))}</p></div><div class="tournament-result-personal-score"><strong>${winners[0].tp} <small>TP</small></strong><span>${winners[0].gp} Total GP · <em>${signed(winners[0].diff)} Diff GP</em></span></div></section>` : ''}
      <section class="tournament-result-card tournament-result-topten"><h3>${escape(t(model.team ? 'results.topTeams' : 'results.topPlayers'))}</h3><div class="tournament-result-tables">${table(model.entries.slice(0, 5))}${model.entries.length > 5 ? table(model.entries.slice(5)) : ''}</div></section>
      <footer class="tournament-result-summary"><span>${model.entryCount} ${escape(t(model.team ? 'results.rosters' : 'results.players'))}${model.team ? ` · ${model.playerCount} ${escape(t('results.players'))}` : ''} · ${model.roundCount} ${escape(t('results.rounds'))}</span><span>${escape(t('results.published'))} ${escape(formatDate(model.completedAt, locale))}</span></footer>
      <p class="field-help" data-tournament-results-error role="status" aria-live="polite"></p>
    </section>`;
  }

  // Logos are restricted to the application's image routes or inline raster data.
  function createCanvas(model, { t, locale = 'ru', document: doc = document, colors = {}, logos = new Map() } = {}) {
    if (!model?.entries.length) throw new Error(t('results.exportFailed'));
    const palette = { surface: '#101010', medallion: '#111111', panel: '#202020', ink: '#f4f4f4', muted: '#b9b9b9', line: '#3b3b3b', accent: '#ff7a1a', good: '#39c27f', ...colors };
    const canvas = doc.createElement('canvas'); canvas.width = 1200;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('results.exportFailed'));
    const font = (size, weight = 500) => { ctx.font = `${weight} ${size}px "Segoe UI", Arial, sans-serif`; };
    function lines(value, width, size, weight = 500) {
      font(size, weight);
      const output = []; let current = '';
      // Grapheme segmentation keeps names in languages without spaces and emoji intact.
      const segments = typeof Intl.Segmenter === 'function' ? [...new Intl.Segmenter(locale, { granularity: 'grapheme' }).segment(String(value))].map(item => item.segment) : Array.from(String(value));
      for (const char of segments) {
        if (char === '\n' || (current && ctx.measureText(current + char).width > width)) { output.push(current.trimEnd()); current = char === '\n' ? '' : char; }
        else current += char;
      }
      if (current || !output.length) output.push(current.trimEnd());
      return output;
    }
    const champion = model.sharedPodium ? null : model.entries[0];
    const heroLines = champion ? lines(label(champion, t), 445, 58, 750) : [];
    const titleLines = lines(model.name, 1112, 18, 650);
    const headHeight = 192 + titleLines.length * 25;
    const heroHeight = champion ? Math.max(334, 176 + heroLines.length * 65 + (champion.members.length ? lines(champion.members.join(' · '), 605, 13).length * 20 : 0)) : 0;
    // Shared places get a full row per medal, wrapped to at most three cards per line.
    const cardRows = [];
    for (const group of model.podium) {
      if (champion && group[0].rank === 1) continue;
      for (let i = 0; i < group.length; i += 3) {
        const cards = group.slice(i, i + 3);
        const width = champion ? 416 : (1112 - 16 * (cards.length - 1)) / cards.length;
        const height = Math.max(154, ...cards.map(row => {
          const nameHeight = lines(label(row, t), width - 48, 23, 650).length * 28;
          const members = row.rank === 1 ? row.members.join(' · ') : '';
          return 108 + nameHeight + (members ? lines(members, width - 48, 13).length * 18 : 0);
        }));
        cardRows.push({ cards, width, height });
      }
    }
    const podiumHeight = Math.max(heroHeight, cardRows.reduce((sum, row) => sum + row.height + 16, -16));
    const winnerName = model.personalWinners.map(row => label(row, t)).join(' · ');
    const personalHeight = model.personalWinners.length ? Math.max(90, 52 + lines(winnerName, 690, 25, 700).length * 31 + lines([...new Set(model.personalWinners.map(row => row.rosters))].join(' · '), 690, 12).length * 17) : 0;
    const columns = [model.entries.slice(0, 5), model.entries.slice(5)].filter(rows => rows.length);
    const columnWidth = columns.length > 1 ? 520 : 1066;
    const rowHeights = columns.map(rows => rows.map(row => Math.max(40, 14 + lines(label(row, t), columnWidth - (model.team ? 246 : 276), 14, 600).length * 19)));
    const tableHeight = 95 + Math.max(...rowHeights.map(heights => heights.reduce((sum, height) => sum + height, 0)));
    canvas.height = Math.max(1120, headHeight + podiumHeight + personalHeight + tableHeight + 150);
    // Changing canvas dimensions resets its context state.
    ctx.textBaseline = 'top';
    ctx.fillStyle = palette.surface; ctx.fillRect(0, 0, canvas.width, canvas.height);
    function text(value, x, y, size, color = palette.ink, weight = 500, width = 2000, lineHeight = size * 1.3, strike = false) {
      const wrapped = lines(value, width, size, weight); font(size, weight); ctx.fillStyle = color;
      for (let i = 0; i < wrapped.length; i++) {
        const top = y + i * lineHeight;
        ctx.fillText(wrapped[i], x, top);
        if (strike) ctx.fillRect(x, top + size * .56, ctx.measureText(wrapped[i]).width, Math.max(1, size / 16));
      }
      return wrapped.length * lineHeight;
    }
    function box(x, y, width, height, stroke = palette.line) {
      ctx.fillStyle = palette.panel; ctx.strokeStyle = stroke; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.roundRect(x, y, width, height, 10); ctx.fill(); ctx.stroke();
    }
    function line(x, y, width) { ctx.strokeStyle = palette.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + width, y); ctx.stroke(); }
    function circle(row, x, y, size, accent = false) {
      ctx.beginPath(); ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2); ctx.fillStyle = palette.medallion; ctx.fill(); ctx.strokeStyle = accent ? palette.accent : palette.line; ctx.lineWidth = 2; ctx.stroke();
      const image = logos.get(row.logo);
      if (image?.naturalWidth && image?.naturalHeight) {
        const scale = size * .7 / Math.max(image.naturalWidth, image.naturalHeight);
        const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
        ctx.drawImage(image, x + (size - width) / 2, y + (size - height) / 2, width, height);
      } else {
        const value = row.initials || initial(label(row, t)); font(size * (value.length > 1 ? .32 : .43), 750);
        ctx.fillStyle = palette.accent; ctx.fillText(value, x + (size - ctx.measureText(value).width) / 2, y + size * .25);
      }
    }
    text('†  KT COMPANION', 44, 40, 15, palette.accent, 750);
    text(t('results.completed'), 920, 43, 12, palette.good, 600, 236);
    text(t('results.final').toUpperCase(), 44, 94, 11, palette.accent, 700);
    text(t('results.title'), 44, 118, 43, palette.ink, 700);
    text(model.name, 44, 180, 18, palette.ink, 650, 1112, 25);
    text(metadata(model, locale), 44, 184 + titleLines.length * 25, 11, palette.muted, 500, 1112);
    let y = headHeight + 32;
    if (champion) {
      const heroWidth = cardRows.length ? 680 : 1112;
      box(44, y, heroWidth, podiumHeight, palette.accent);
      text(medalLabel(champion, t).toUpperCase(), 72, y + 25, 11, palette.accent, 700, heroWidth - 150);
      text(`${champion.tp} TP`, 44 + heroWidth - 100, y + 25, 18, palette.ink, 650);
      text(label(champion, t), 72, y + 76, 58, palette.ink, 750, 445, 65, champion.removed);
      circle(champion, 44 + heroWidth - 155, y + 110, 100, true);
      if (champion.members.length) text(champion.members.join(' · '), 72, y + 87 + heroLines.length * 65, 13, palette.muted, 500, heroWidth - 56, 20);
      line(72, y + podiumHeight - 58, heroWidth - 56);
      text(record(champion), 72, y + podiumHeight - 37, 11, palette.muted);
      if (champion.showGp) text(`${champion.gp} ${model.team ? 'GP' : 'VP'}`, 44 + heroWidth - 100, y + podiumHeight - 37, 14, palette.ink, 650);
    }
    let runnerY = y;
    for (const { cards, width, height } of cardRows) {
      cards.forEach((row, i) => {
        const x = champion ? 740 : 44 + i * (width + 16);
        const color = row.rank === 1 ? palette.accent : palette.muted;
        box(x, runnerY, width, height, row.rank === 1 ? palette.accent : palette.line);
        text(String(row.rank).padStart(2, '0'), x + 24, runnerY + 18, 29, color, 650);
        circle(row, x + width - 66, runnerY + 19, 38, row.rank === 1);
        text(medalLabel(row, t).toUpperCase(), x + 24, runnerY + 54, 10, color, 600);
        const nameHeight = text(label(row, t), x + 24, runnerY + 75, 23, palette.ink, 650, width - 48, 28, row.removed);
        if (row.rank === 1 && row.members.length) text(row.members.join(' · '), x + 24, runnerY + 77 + nameHeight, 13, palette.muted, 500, width - 48, 18);
        text(`${row.tp} TP${row.showGp ? ` · ${row.gp} ${model.team ? 'GP' : 'VP'}` : ''}`, x + 24, runnerY + height - 26, 11, palette.muted);
      });
      runnerY += height + 16;
    }
    y += podiumHeight + 20;
    if (personalHeight) {
      box(44, y, 1112, personalHeight);
      text('☆', 68, y + 26, 38, palette.accent);
      text(t('results.personalWinner').toUpperCase(), 122, y + 17, 10, palette.accent, 700);
      const nameHeight = text(winnerName, 122, y + 36, 25, palette.ink, 700, 690, 31);
      text([...new Set(model.personalWinners.map(row => row.rosters))].join(' · '), 122, y + 38 + nameHeight, 12, palette.muted, 500, 690, 17);
      const winner = model.personalWinners[0];
      text(`${winner.tp} TP`, 1015, y + 22, 25, palette.ink, 650);
      text(`${winner.gp} Total GP · ${signed(winner.diff)} Diff GP`, 913, y + 58, 11, palette.good, 500, 220);
      y += personalHeight + 22;
    }
    box(44, y, 1112, tableHeight);
    text(t(model.team ? 'results.topTeams' : 'results.topPlayers'), 66, y + 20, 18, palette.ink, 650);
    columns.forEach((rows, column) => {
      const x = 66 + column * 548; let rowY = y + 87;
      text('#', x + 8, y + 60, 10, palette.muted);
      text(t(model.team ? 'results.roster' : 'results.player'), x + 40, y + 60, 10, palette.muted, 500, columnWidth - 246);
      text('TP', x + columnWidth - 180, y + 60, 10, palette.muted);
      if (model.showGp) text(model.team ? 'GP' : 'VP', x + columnWidth - 120, y + 60, 10, palette.muted);
      text(t('results.wdl'), x + columnWidth - 70, y + 60, 10, palette.muted);
      line(x, rowY - 8, columnWidth);
      rows.forEach((row, i) => {
        text(String(row.rank).padStart(2, '0'), x + 8, rowY + 4, 12, row.rank === 1 ? palette.accent : palette.muted);
        if (!model.team) circle(row, x + 38, rowY - 1, 24);
        text(label(row, t), x + (model.team ? 40 : 70), rowY + 3, 14, row.rank === 1 ? palette.accent : palette.ink, 600, columnWidth - (model.team ? 246 : 276), 19, row.removed);
        text(row.tp, x + columnWidth - 180, rowY + 3, 14, palette.ink, 700);
        if (model.showGp) text(row.gp, x + columnWidth - 120, rowY + 3, 13);
        text(record(row), x + columnWidth - 70, rowY + 5, 10, palette.muted);
        rowY += rowHeights[column][i]; if (i < rows.length - 1) line(x, rowY - 6, columnWidth);
      });
    });
    const footerY = Math.max(y + tableHeight + 35, canvas.height - 62);
    line(44, footerY, 1112);
    text(`${model.entryCount} ${t(model.team ? 'results.rosters' : 'results.players')} · ${model.roundCount} ${t('results.rounds')}`, 44, footerY + 20, 11, palette.muted);
    text(`${t('results.published')} ${formatDate(model.completedAt, locale)}`, 760, footerY + 20, 11, palette.muted, 500, 395);
    return canvas;
  }

  async function download(data, options = {}) {
    const model = buildModel(data), doc = options.document || document;
    const logos = new Map();
    const sources = [...new Set([...(model?.podium || []).flat(), ...(model && !model.team ? model.entries : [])].map(row => row.logo).filter(Boolean))];
    await Promise.all(sources.map(src => new Promise(resolve => {
      const image = doc.createElement('img');
      const finish = () => { clearTimeout(timer); image.onload = image.onerror = null; resolve(); };
      const timer = setTimeout(finish, 4000);
      image.onload = () => { logos.set(src, image); finish(); };
      image.onerror = finish;
      image.src = src;
    })));
    const canvas = createCanvas(model, { ...options, document: doc, logos });
    const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error(options.t('results.exportFailed'))), 'image/png'));
    const url = URL.createObjectURL(blob), link = doc.createElement('a');
    link.href = url; link.download = `${(model.name || model.slug).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 120)}-results.png`;
    try { doc.body.appendChild(link); link.click(); }
    finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  return { defaultIndividualTiebreakers, isReady, standingsParticipants, buildModel, render, createCanvas, download };
});
