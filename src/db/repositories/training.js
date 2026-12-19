const { progression } = require('../../domain/training-progression');
const bank = require('../../domain/training');
const catalogStore = require('./training-catalog');
const { reconcile } = require('../../../public/training/session-bank');
const teams = require('../../../public/training/team-courses');

function sessionView(row) {
  return row ? {
    id: row.id, bankVersion: row.bank_version, mode: row.mode, team: row.team || 'core', status: row.status,
    cursor: row.cursor, items: row.items, startedAt: row.started_at,
    finishedAt: row.finished_at
  } : null;
}

// Every read or write takes the same per-account lock inside the route transaction.
// A device therefore receives one coherent revision, not a mixture of old totals
// and new answers. Different accounts never block each other's training.
async function lockProfile(client, userId) {
  await client.query(`INSERT INTO training_profiles(user_id,curriculum)
    SELECT u.id,CASE WHEN u.created_at >= b.approved_ops_2026_at THEN 'approved-ops-2026' ELSE 'legacy' END
    FROM accounts.users u CROSS JOIN knowthykt.training_bank_state b
    WHERE u.id=$1 AND b.id=TRUE ON CONFLICT DO NOTHING`, [userId]);
  const { rows: [row] } = await client.query("SELECT * FROM training_profiles WHERE user_id=$1 FOR UPDATE", [userId]);
  return row;
}

async function findSession(client, userId, id) {
  const { rows: [row] } = await client.query("SELECT * FROM training_sessions WHERE user_id=$1 AND id=$2", [userId, id]);
  return row || null;
}

async function activeSession(client, userId) {
  const { rows: [row] } = await client.query("SELECT * FROM training_sessions WHERE user_id=$1 AND status='active'", [userId]);
  return row || null;
}

async function saveProfile(client, profile, completed = false) {
  await client.query(`UPDATE training_profiles SET stats=$2, revision=revision+1,
    completed_count=completed_count+$3, updated_at=NOW() WHERE user_id=$1`,
  [profile.user_id, JSON.stringify(profile.stats), Number(completed)]);
  profile.revision += 1;
  if (completed) profile.completed_count += 1;
}

async function repairActive(client, userId, profile, catalog) {
  const active = await activeSession(client, userId);
  if (active && reconcile(active, catalog.questions, bank.sessionItem, pool => bank.shuffled(pool)[0], profile.stats, profile.curriculum || teams.LEGACY_CURRICULUM)) {
    await client.query('UPDATE training_sessions SET items=$2 WHERE id=$1', [active.id, JSON.stringify(active.items)]);
    await saveProfile(client, profile);
  }
  return active;
}
function journeyChange(profile, catalog) {
  const journey = progression(profile.stats, catalog.questions, profile.rank_tier, profile.curriculum || teams.LEGACY_CURRICULUM);
  // This durable marker survives course changes, qualification and inbox cleanup.
  // A player receives this notice only once for the lifetime of their account.
  const notify = journey.recertification && !profile.recertification_key;
  return { journey, notify, changed: journey.rank.tier !== profile.rank_tier || notify };
}
async function syncJourney(client, profile, catalog) {
  const { journey, notify, changed } = journeyChange(profile, catalog);
  const key = 'once';
  if (changed) {
    await client.query(`UPDATE knowthykt.training_profiles SET rank_tier=$2,recertification_key=$3 WHERE user_id=$1`,
      [profile.user_id, journey.rank.tier, notify ? key : profile.recertification_key]);
    profile.rank_tier = journey.rank.tier;
    if (notify) profile.recertification_key = key;
  }
  if (notify) {
    // Profile locking serializes devices; the fixed ID also protects retries.
    const payload = { id: 'knowthykt_recertification:' + key, type: 'knowthykt_recertification',
      title: 'Know Thy Kill Team · Переаттестация',
      excerpt: `База вопросов обновилась. Звание «${journey.rank.name}» и ${journey.xp} XP сохранены. Подтвердите звание по актуальным вопросам: осталось ${journey.recertificationRemaining} XP курса.`,
      href: '/knowthykt#journey', createdAt: new Date().toISOString() };
    await client.query(`INSERT INTO knowthykt.notification_messages(user_id,notification_id,payload,created_at)
      VALUES($1,$2,$3,$4) ON CONFLICT(user_id,notification_id) DO NOTHING`,
      [profile.user_id, payload.id, JSON.stringify(payload), payload.createdAt]);
  }
  return journey;
}
function teamAwardsChange(profile, catalog) {
  const awards = { ...profile.team_awards };
  let changed = false;
  for (const course of teams.progress(catalog.questions, profile.stats, awards)) {
    if (course.qualified && !awards[course.id]) {
      awards[course.id] = { earnedAt: new Date().toISOString(), questionCount: course.total };
      changed = true;
    }
  }
  return { awards, changed };
}
async function syncTeams(client, profile, catalog) {
  const { awards, changed } = teamAwardsChange(profile, catalog);
  if (changed) {
    await client.query('UPDATE knowthykt.training_profiles SET team_awards=$2 WHERE user_id=$1', [profile.user_id, JSON.stringify(awards)]);
    profile.team_awards = awards;
  }
  return teams.progress(catalog.questions, profile.stats, awards);
}
const SYNC_BATCH_SIZE = 500;
async function syncAllJourneys(client, catalog, { batchSize = SYNC_BATCH_SIZE } = {}) {
  // Caller holds the exclusive bank lock. Preserve titles before changing the
  // curriculum, then notify affected accounts after it changes, including offline users.
  // Every training write takes the shared bank lock first, so stats cannot change
  // while this runs. Profiles are read in pages without row locks; only those whose
  // title, notice or awards actually change are locked, re-read and written.
  let after = 0;
  for (;;) {
    // SELECT *: older migrations call this before later profile columns exist.
    const { rows } = await client.query('SELECT * FROM knowthykt.training_profiles WHERE user_id>$1 ORDER BY user_id LIMIT $2', [after, batchSize]);
    for (const candidate of rows) {
      if (!journeyChange(candidate, catalog).changed && !teamAwardsChange(candidate, catalog).changed) continue;
      const { rows: [profile] } = await client.query('SELECT * FROM knowthykt.training_profiles WHERE user_id=$1 FOR UPDATE', [candidate.user_id]);
      if (!profile) continue;
      await syncJourney(client, profile, catalog);
      await syncTeams(client, profile, catalog);
    }
    if (rows.length < batchSize) return;
    after = rows.at(-1).user_id;
  }
}
async function state(client, user, profile, bankVersion, catalog) {
  const active = await repairActive(client, user.id, profile, catalog);
  const journey = await syncJourney(client, profile, catalog);
  const teamAchievements = await syncTeams(client, profile, catalog);
  const { rows: history } = await client.query(`SELECT * FROM training_sessions WHERE user_id=$1
    AND status<>'active' ORDER BY started_at DESC,id DESC LIMIT 100`, [user.id]);
  return {
    bankVersion, bankRevision: catalog.revision, curriculum: profile.curriculum || teams.LEGACY_CURRICULUM,
    user: { id: user.id, name: user.name, isAdmin: Boolean(user.isAdmin) }, revision: profile.revision,
    stats: profile.stats, completedCount: profile.completed_count, journey, teamAchievements,
    active: sessionView(active), history: history.map(sessionView), historyLimit: 100
  };
}

// Public achievement only: never include individual answers, sessions or timestamps.
async function publicJourney(client, userId) {
  let stats = {}, retainedTier = 1, curriculum = teams.CURRENT_CURRICULUM;
  if (userId) {
    const { rows: [row] } = await client.query(`SELECT p.stats,r.rank_tier,c.curriculum,u.created_at FROM users u
      LEFT JOIN knowthykt.public_progress p ON p.user_id=u.id
      LEFT JOIN knowthykt.public_course_cohorts c ON c.user_id=u.id
      LEFT JOIN knowthykt.public_ranks r ON r.user_id=u.id WHERE u.id=$1`, [userId]);
    if (!row) return null;
    stats = row.stats;
    retainedTier = row.rank_tier;
    if (row.curriculum) curriculum = row.curriculum;
    else {
      const { rows: [release] } = await client.query('SELECT approved_ops_2026_at FROM knowthykt.public_curriculum');
      curriculum = teams.curriculumForRegistration(row.created_at, release?.approved_ops_2026_at);
    }
  }
  const { rows } = await client.query('SELECT * FROM knowthykt.public_questions ORDER BY id');
  const { xp, courseXp, rank, next, remaining, percent, total, solved, mastered, recertification, recertificationRemaining } = progression(stats, rows.map(catalogStore.view), retainedTier, curriculum);
  return { xp, courseXp, rank, next, remaining, percent, total, solved, mastered, recertification, recertificationRemaining };
}

async function publicTeamAchievements(client, userId) {
  let stats = {}, awards = {};
  if (userId) {
    const { rows: [row] } = await client.query(`SELECT p.stats,a.team_awards FROM users u
      LEFT JOIN knowthykt.public_progress p ON p.user_id=u.id
      LEFT JOIN knowthykt.public_team_awards a ON a.user_id=u.id WHERE u.id=$1`, [userId]);
    if (!row) return [];
    stats = row.stats;
    awards = row.team_awards;
  }
  const { rows } = await client.query('SELECT * FROM knowthykt.public_questions ORDER BY id');
  return teams.progress(rows.map(catalogStore.view), stats, awards);
}

module.exports = { sessionView, lockProfile, findSession, activeSession, repairActive, saveProfile, state, publicJourney, publicTeamAchievements, syncJourney, syncAllJourneys };
