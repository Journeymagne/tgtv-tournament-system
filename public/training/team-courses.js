(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KTTrainingTeams = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const CURRENT_CURRICULUM = 'approved-ops-2026';
  const LEGACY_CURRICULUM = 'legacy';
  const teams = [{ id: 'hand-of-the-archon', name: 'Hand of the Archon' },
    { id: 'blades-of-khaine', name: 'Blades of Khaine' },
    { id: CURRENT_CURRICULUM, name: 'Approved Ops 2026', kind: 'missions',
      title: 'Знаток Approved Ops 2026', titleEn: 'Approved Ops 2026 expert' }];
  const valid = team => team === 'core' || teams.some(value => value.id === team);
  function curriculumForRegistration(registeredAt, releasedAt) {
    const registered = registeredAt ? new Date(registeredAt).getTime() : NaN;
    const released = releasedAt ? new Date(releasedAt).getTime() : NaN;
    return Number.isFinite(registered) && Number.isFinite(released) && registered >= released
      ? CURRENT_CURRICULUM : LEGACY_CURRICULUM;
  }
  function matches(q, team = 'core', mode = 'mixed', curriculum = CURRENT_CURRICULUM) {
    const belongs = team === 'core' ? !q.team && (!q.course || curriculum === CURRENT_CURRICULUM)
      : team === CURRENT_CURRICULUM ? q.course === team : q.team === team;
    return belongs && (mode === 'mixed' || q.difficulty === Number(mode));
  }
  const unsolved = (q, stats = {}) => !(stats[q.id]?.correct > 0);
  function available(questions, stats = {}, team = 'core', mode = 'mixed', curriculum = CURRENT_CURRICULUM) {
    return questions.filter(q => (!q.status || q.status === 'active') && matches(q, team, mode, curriculum) &&
      (team === 'core' ? !stats[q.id]?.lastCorrect : unsolved(q, stats)));
  }
  function select(questions, stats, team, mode, shuffle, curriculum = CURRENT_CURRICULUM) {
    const pool = available(questions, stats, team, mode, curriculum);
    return shuffle(pool).slice(0, 20);
  }
  function progress(questions, stats = {}, awards = {}) {
    return teams.map(team => {
      const pool = questions.filter(q => matches(q, team.id) && (!q.status || q.status === 'active'));
      const solved = pool.filter(q => stats?.[q.id]?.correct > 0).length;
      const qualified = pool.length > 0 && solved === pool.length;
      return { ...team, total: pool.length, solved, qualified, earned: Boolean(awards?.[team.id]) || qualified,
        earnedAt: awards?.[team.id]?.earnedAt || null, percent: pool.length ? Math.floor(solved / pool.length * 100) : 0 };
    });
  }
  return { teams, valid, matches, unsolved, available, select, progress,
    CURRENT_CURRICULUM, LEGACY_CURRICULUM, curriculumForRegistration };
});
