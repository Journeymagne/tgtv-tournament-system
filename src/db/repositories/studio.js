const { randomUUID } = require("node:crypto");
const { HttpError } = require("../../http/io");
const reviews = require("./studio-reviews");
const comments = require("./studio-comments");
const quotas = require("../../resources/quotas");

// Keep large snapshots in PostgreSQL. Comparing their JSON directly also
// recognizes a reverted edit even when the dates and revisions differ.
const draftFields = `
  project_id, revision, updated_at, publication_id, published_at, published_revision,
  playtest_id, playtested_at, contest_entry, approved_at, approval_revision, storage_bytes,
  project->'team' AS team, jsonb_array_length(project->'operatives') AS count,
  project->'layout'->>'accent' AS accent,
  published IS NOT NULL AS listed,
  COALESCE(published,withdrawn)->'team'->>'version' AS published_version,
  COALESCE(published,withdrawn)->'team'->>'name' AS published_name,
  project <> COALESCE(published,withdrawn) AS has_changes,
  playtest->'team'->>'version' AS playtest_version,
  project <> playtest AS playtest_changes`;

function draftSummary(row) {
  return {
    id: row.project_id, name: row.team.name, subtitle: row.team.subtitle || "", version: row.team.version || "",
    logo: row.team.logo || "", operativeCount: row.count, accent: row.accent, updatedAt: row.updated_at,
    contestEntry: row.contest_entry, approval: approval(row),
    revision: row.revision, publicationId: row.publication_id, publishedAt: row.published_at,
    listed: row.listed, publishedVersion: row.published_version, publishedName: row.published_name,
    hasChanges: !!row.has_changes, playtestId: row.playtest_id, playtestedAt: row.playtested_at,
    playtestVersion: row.playtest_version, playtestChanges: !!row.playtest_changes
  };
}

function approval(row) {
  return { granted: !!row.approved_at, grantedAt: row.approved_at || null, revision: row.approval_revision || 0 };
}
function projectView(row, published = false) {
  const project = published ? row.published : row.project;
  const team = { ...project.team };
  if (row.approved_at) team.sealOfApproval = true;
  else delete team.sealOfApproval;
  return { ...project, team };
}

async function drafts(client, owner) {
  const { rows } = await client.query(`SELECT ${draftFields} FROM studio_projects
    WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC`, [owner]);
  const ids = rows.filter(row => row.listed).map(row => row.publication_id);
  const ratings = await reviews.summaries(client, ids);
  const counts = await comments.counts(client, ids);
  return rows.map(row => ({ ...draftSummary(row),
    ratingSummary: ratings[row.publication_id], commentCount: counts[row.publication_id] || 0 }));
}

async function draft(client, owner, id) {
  const { rows } = await client.query(`SELECT project, ${draftFields} FROM studio_projects WHERE owner_id=$1 AND project_id=$2 AND deleted_at IS NULL`, [owner, id]);
  return rows[0] ? { ...draftSummary(rows[0]), project: projectView(rows[0]) } : null;
}

function ownerControls(row, owner, superAdmin = false) {
  return { ...(owner != null && String(row.owner_id) === String(owner)
    ? { canRename: true, projectId: row.project_id, revision: row.revision } : {}),
    ...(superAdmin ? { canDeletePublication: true, canManageApproval: true, revision: row.revision } : {}) };
}

const author = row => ({ id: row.owner_id, name: row.author_name });

async function library(client, search, offset, limit = 32, owner = null, superAdmin = false, filters = {}) {
  const where = "studio_projects.deleted_at IS NULL AND published IS NOT NULL AND strpos(lower((published->'team'->>'name') || ' ' || COALESCE(published->'team'->>'subtitle','')),lower($1))>0"
    + (filters.contest ? " AND contest_entry" : "")
    + (filters.approved ? " AND approved_at IS NOT NULL" : "");
  const { rows } = await client.query(`SELECT owner_id, project_id, revision, publication_id, published_at, contest_entry, approved_at, approval_revision, published->'team' AS team,
    jsonb_array_length(published->'operatives') AS count, published->'layout'->>'accent' AS accent,
    users.name AS author_name FROM studio_projects JOIN users ON users.id=studio_projects.owner_id
    WHERE ${where} ORDER BY published_at DESC, publication_id LIMIT $2 OFFSET $3`, [search, limit, offset]);
  const count = await client.query(`SELECT count(*)::int AS total FROM studio_projects WHERE ${where}`, [search]);
  const ratings = await reviews.summaries(client, rows.map(row=>row.publication_id));
  const commentCounts = await comments.counts(client, rows.map(row=>row.publication_id));
  return { teams: rows.map(row => ({ id: row.publication_id, name: row.team.name, subtitle: row.team.subtitle || "",
    version: row.team.version || "", logo: row.team.logo || "", operativeCount: row.count, accent: row.accent, updatedAt: row.published_at, contestEntry: row.contest_entry, approval: approval(row),
    author: author(row), ratingSummary: ratings[row.publication_id], commentCount:commentCounts[row.publication_id]||0, ...ownerControls(row, owner, superAdmin) })), total: count.rows[0].total };
}

async function publication(client, id, owner = null, superAdmin = false) {
  const { rows: [row] } = await client.query(`SELECT owner_id, project_id, revision, published, published_at, published_revision,
    contest_entry, approved_at, approval_revision, users.name AS author_name FROM studio_projects
    JOIN users ON users.id=studio_projects.owner_id
    WHERE publication_id=$1 AND published IS NOT NULL AND studio_projects.deleted_at IS NULL`, [id]);
  if (!row) return null;
  const project = projectView(row, true), { team } = project;
  return { id, project, name: team.name, subtitle: team.subtitle || "", version: team.version || "", logo: team.logo || "",
    operativeCount: project.operatives.length, accent: project.layout.accent, contestEntry: row.contest_entry,
    updatedAt: row.published_at, approval: approval(row), author: author(row), publishedRevision: row.published_revision,
    ratingSummary: (await reviews.summaries(client,[id]))[id], commentCount:(await comments.counts(client,[id]))[id]||0, ...ownerControls(row, owner, superAdmin) };
}

async function lockDraft(client, owner, id, revision, loadProject = false) {
  await quotas.lock(client, owner);
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["studio:" + owner + ":" + id]);
  const { rows: [row] } = await client.query(`SELECT deleted_at, withdrawn IS NOT NULL AS withdrawn,
    ${loadProject ? "project," : ""} ${draftFields} FROM studio_projects
    WHERE owner_id=$1 AND project_id=$2 FOR UPDATE`, [owner, id]);
  if (!row) throw new HttpError(404, "Команда не найдена.");
  if (row.deleted_at) throw new HttpError(410, "Команда удалена.");
  if (row.revision !== revision) throw new HttpError(409, "Команда изменена в другой вкладке. Обновите список и проверьте версию.");
  return row;
}

async function duplicate(client, owner, id, revision) {
  const { project } = await lockDraft(client, owner, id, revision, true);
  const suffix = " (копия)";
  project.team.id = "custom-" + randomUUID();
  project.team.name = project.team.name.slice(0, 200 - suffix.length) + suffix;
  return save(client, owner, project, 0, false);
}

async function previousPublication(client, owner, id) {
  const { rows: [row] } = await client.query(`SELECT withdrawn AS published, published_at, approved_at
    FROM studio_projects WHERE owner_id=$1 AND project_id=$2 AND deleted_at IS NULL AND withdrawn IS NOT NULL`, [owner, id]);
  if (!row) throw new HttpError(404, "Снятая публикация не найдена.");
  return { project: projectView(row, true), updatedAt: row.published_at };
}

async function playtest(client, id) {
  const { rows: [row] } = await client.query(`SELECT playtest AS project, playtested_at
    FROM studio_projects WHERE playtest_id=$1 AND deleted_at IS NULL`, [id]);
  if (!row) throw new HttpError(404, "Ссылка недоступна.");
  return { project: projectView(row), updatedAt: row.playtested_at };
}

async function manage(client, owner, id, { action, revision, contestEntry }) {
  const row = await lockDraft(client, owner, id, revision, action === "publish");
  if ((action === "publish" || action === "playtest") && !row.team.name.trim()) {
    throw new HttpError(400, "Укажите название команды перед публикацией.");
  }
  if (action === "publish") return save(client, owner, row.project, revision, true, undefined, contestEntry);
  if ((["withdraw", "contest"].includes(action) && !row.listed) ||
      (action === "restore" && !row.withdrawn) || (action === "revoke" && !row.playtest_id)) {
    throw new HttpError(409, "Публикация недоступна. Обновите список команд.");
  }
  if (action === "restore" || action === "playtest") await quotas.spend(client, owner, "studioPublishHour", 3600);
  // A playtest has its own revocable URL. Nobody with an old library link can
  // see the test build. Restoring never takes content from the current draft.
  const clearLink = "playtest=NULL, playtest_id=NULL, playtested_at=NULL";
  const updates = {
    contest: "contest_entry=$3",
    withdraw: "withdrawn=published, published=NULL",
    restore: "published=withdrawn, withdrawn=NULL, " + clearLink,
    playtest: `withdrawn=COALESCE(published,withdrawn), published=NULL,
      playtest=project, playtest_id=COALESCE(playtest_id,$3), playtested_at=NOW()`,
    revoke: clearLink
  };
  const params = [owner, id];
  if (action === "contest") params.push(contestEntry);
  if (action === "playtest") params.push(randomUUID());
  const { rows: [updated] } = await client.query(`UPDATE studio_projects SET ${updates[action]}, revision=revision+1
    WHERE owner_id=$1 AND project_id=$2 RETURNING ${draftFields}`, params);
  if (action === "playtest") {
    const { bytes } = await quotas.studioUsage(client, owner);
    const limits = await quotas.limits(client, owner);
    quotas.check("studioStorageBytes", limits.studioStorageBytes, bytes - Number(updated.storage_bytes) + Number(row.storage_bytes), bytes);
  }
  return draftSummary(updated);
}

async function rename(client, owner, id, name, revision) {
  const previous = await lockDraft(client, owner, id, revision);
  if (previous.team.name === name && (!previous.listed || previous.published_name === name)) return draftSummary(previous);
  const limits = await quotas.limits(client, owner), usage = await quotas.studioUsage(client, owner);
  const { rows: [size] } = await client.query(`SELECT octet_length(jsonb_set(project,'{team,name}',to_jsonb($3::text))::text)+
    COALESCE(octet_length(jsonb_set(published,'{team,name}',to_jsonb($3::text))::text),0)
    + COALESCE(octet_length(withdrawn::text),0) + COALESCE(octet_length(playtest::text),0) AS bytes
    FROM studio_projects WHERE owner_id=$1 AND project_id=$2`, [owner,id,name]);
  quotas.check('studioStorageBytes', limits.studioStorageBytes, usage.bytes, usage.bytes-Number(previous.storage_bytes)+size.bytes);
  // Change only the title in each snapshot; private rules must stay private.
  const { rows: [updated] } = await client.query(`UPDATE studio_projects SET
    project=jsonb_set(project,'{team,name}',to_jsonb($3::text)),
    published=CASE WHEN published IS NULL THEN NULL ELSE jsonb_set(published,'{team,name}',to_jsonb($3::text)) END,
    revision=revision+1, updated_at=NOW()
    WHERE owner_id=$1 AND project_id=$2 RETURNING ${draftFields}`, [owner, id, name]);
  return draftSummary(updated);
}

// The router supplies a transaction. The lock covers first saves as well as
// existing rows, so two tabs cannot both create revision 1 for the same draft.
async function save(client, owner, project, revision, publish = false, recoveryId, contestEntry) {
  await quotas.lock(client, owner);
  // Approval is server-owned metadata, never an author-controlled JSON field.
  project = { ...project, team: { ...project.team } };
  delete project.team.sealOfApproval;
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["studio:" + owner + ":" + project.team.id]);
  const { rows } = await client.query(`SELECT deleted_at, ${draftFields} FROM studio_projects WHERE owner_id=$1 AND project_id=$2`, [owner, project.team.id]);
  const previous = rows[0];
  if (previous?.deleted_at) throw new HttpError(410, "Команда удалена. Создайте новую команду, чтобы продолжить работу.");
  if ((previous?.revision || 0) !== revision) {
    if (!recoveryId) throw new HttpError(409, "Команда изменена в другой вкладке. Сохраните правки отдельным черновиком в аккаунте.");
    // Preserve both versions in PostgreSQL. A conflicting publish only creates
    // a private draft; the existing publication must not change implicitly.
    const copy = structuredClone(project), suffix = " (копия правок)";
    copy.team.id = recoveryId;
    copy.team.name = copy.team.name.slice(0, 200 - suffix.length) + suffix;
    const recovered = await save(client, owner, copy, 0, false);
    return { ...recovered, recoveredFrom: project.team.id, original: previous ? draftSummary(previous) : null };
  }
  const limits = await quotas.limits(client, owner);
  const usage = await quotas.studioUsage(client, owner);
  const { rows: [size] } = await client.query(`SELECT octet_length($1::jsonb::text) * (CASE WHEN $2 THEN 2 ELSE 1 END)
    + CASE WHEN $2 THEN 0 ELSE COALESCE((SELECT storage_bytes-octet_length(project::text)
      FROM studio_projects WHERE owner_id=$3 AND project_id=$4),0) END AS bytes`, [project, publish, owner, project.team.id]);
  quotas.check('studioProjects', limits.studioProjects, usage.projects, usage.projects + (previous ? 0 : 1));
  quotas.check('studioStorageBytes', limits.studioStorageBytes, usage.bytes, usage.bytes - Number(previous?.storage_bytes || 0) + Number(size.bytes));
  if (!previous) await quotas.spend(client, owner, 'studioCreateDay', 86400, '', limits);
  if (publish) await quotas.spend(client, owner, 'studioPublishHour', 3600, '', limits);
  await quotas.spend(client, owner, 'studioSaveMinute', 60, '', limits);
  await quotas.spend(client, owner, 'studioSaveHour', 3600, '', limits);
  const now = new Date().toISOString();
  const { rows: saved } = await client.query(`INSERT INTO studio_projects
    (owner_id, project_id, project, revision, updated_at, publication_id, published, published_at, published_revision, contest_entry)
    VALUES ($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN $3::jsonb END,$8,$9,$10) ON CONFLICT (owner_id,project_id) DO UPDATE SET
    project=EXCLUDED.project, revision=EXCLUDED.revision, updated_at=EXCLUDED.updated_at,
    publication_id=EXCLUDED.publication_id, published_at=EXCLUDED.published_at, published_revision=EXCLUDED.published_revision,
    published=CASE WHEN $7 THEN EXCLUDED.project ELSE studio_projects.published END,
    withdrawn=CASE WHEN NOT $7 THEN studio_projects.withdrawn END,
    playtest=CASE WHEN NOT $7 THEN studio_projects.playtest END,
    playtest_id=CASE WHEN NOT $7 THEN studio_projects.playtest_id END,
    playtested_at=CASE WHEN NOT $7 THEN studio_projects.playtested_at END,
    contest_entry=EXCLUDED.contest_entry
    RETURNING ${draftFields}`, [owner, project.team.id, project, revision + 1, now,
    previous?.publication_id || (publish ? randomUUID() : null),
    publish,
    publish ? now : previous?.published_at || null, (previous?.published_revision || 0) + (publish ? 1 : 0),
    (publish ? contestEntry : undefined) ?? previous?.contest_entry ?? false]);
  return draftSummary(saved[0]);
}

async function deletedIds(client, owner) {
  const { rows } = await client.query("SELECT project_id FROM studio_projects WHERE owner_id=$1 AND deleted_at IS NOT NULL", [owner]);
  return rows.map(row => row.project_id);
}

async function remove(client, owner, id, revision) {
  await quotas.lock(client, owner);
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", ["studio:" + owner + ":" + id]);
  const { rows } = await client.query("SELECT revision, deleted_at, publication_id FROM studio_projects WHERE owner_id=$1 AND project_id=$2 FOR UPDATE", [owner, id]);
  const previous = rows[0];
  if (previous?.deleted_at) return { id, deleted: true };
  if (!previous && revision > 0) throw new HttpError(404, "Команда не найдена.");
  if ((previous?.revision || 0) !== revision) throw new HttpError(409, "Команда изменена в другой вкладке. Обновите список черновиков и проверьте её перед удалением.");
  if (!previous) {
    // A local draft needs a tombstone to prevent an in-flight upload reviving it.
    // Creating arbitrary tombstones is still creation and consumes a daily slot.
    const limits = await quotas.limits(client, owner);
    const usage = await quotas.studioUsage(client, owner);
    quotas.check('studioStorageBytes', limits.studioStorageBytes, usage.bytes, usage.bytes + 2);
    await quotas.spend(client, owner, 'studioCreateDay', 86400, '', limits);
  }
  await client.query("DELETE FROM studio_tts_exports WHERE owner_id=$1 AND project_id=$2", [owner, id]);
  if (previous?.publication_id) {
    await client.query("DELETE FROM studio.notification_messages WHERE payload->>'type' IN ('studio_review','studio_comment') AND payload->>'href' LIKE $1",["/studio#/library/"+previous.publication_id+"/%"]);
    await client.query("DELETE FROM studio_comments WHERE publication_id=$1",[previous.publication_id]);
    await client.query("DELETE FROM studio_reviews WHERE publication_id=$1",[previous.publication_id]);
    await client.query("DELETE FROM studio_discussion_state WHERE publication_id=$1",[previous.publication_id]);
  }
  // Also protects local-only drafts whose first upload has not completed yet.
  await client.query(`INSERT INTO studio_projects (owner_id, project_id, project, revision, deleted_at)
    VALUES ($1,$2,'{}'::jsonb,1,NOW()) ON CONFLICT (owner_id,project_id) DO UPDATE SET
    project='{}'::jsonb, published=NULL, publication_id=NULL, published_at=NULL,
    withdrawn=NULL, playtest=NULL, playtest_id=NULL, playtested_at=NULL,
    revision=studio_projects.revision+1, updated_at=NOW(), deleted_at=NOW()`, [owner, id]);
  return { id, deleted: true };
}

async function removePublication(client, actor, publicationId, revision) {
  if (!actor?.isSuperAdmin) throw new HttpError(403, "Удалять чужие команды может только superadmin.");
  const { rows: [team] } = await client.query(`SELECT owner_id, project_id, published->'team'->>'name' AS name
    FROM studio_projects WHERE publication_id=$1 AND deleted_at IS NULL AND published IS NOT NULL`, [publicationId]);
  if (!team) throw new HttpError(404, "Команда не найдена.");
  // Reuse the owner lock, revision check, tombstone and dependent-data cleanup.
  await remove(client, team.owner_id, team.project_id, revision);
  await require("./access").audit(client, actor, "studio.project.delete", "studio_publication", null,
    { publicationId, ownerId: team.owner_id, projectId: team.project_id, name: team.name }, { deleted: true });
  return { id: publicationId, deleted: true };
}

async function setApproval(client, actor, id, input) {
  if (!actor?.isSuperAdmin) throw new HttpError(403, "Выдавать Seal Of Approval может только superadmin.");
  const { rows: [row] } = await client.query(`SELECT * FROM studio_projects
    WHERE publication_id=$1 AND deleted_at IS NULL AND published IS NOT NULL FOR UPDATE`, [id]);
  if (!row) throw new HttpError(404, "Команда не найдена.");
  if (row.approval_revision !== input.revision || row.published_revision !== input.publicationRevision) {
    throw new HttpError(409, "Команда или её печать изменились. Откройте команду заново и повторите действие.");
  }
  if (!!row.approved_at === input.approved) return { approval: approval(row) };
  const { rows: [updated] } = await client.query(`UPDATE studio_projects SET
    approved_at=CASE WHEN $2 THEN NOW() ELSE NULL END,
    approved_by=CASE WHEN $2 THEN $3::integer ELSE NULL END,
    approval_revision=approval_revision+1 WHERE publication_id=$1 RETURNING *`, [id, input.approved, actor.id]);
  await require('./access').audit(client, actor, input.approved ? 'studio.approval.grant' : 'studio.approval.revoke',
    'studio_publication', null, { publicationId: id, ...approval(row) }, { publicationId: id, ...approval(updated) });
  return { approval: approval(updated) };
}

module.exports = { drafts, draft, library, publication, save, deletedIds, remove, removePublication, rename, setApproval,
  manage, duplicate, previousPublication, playtest };
