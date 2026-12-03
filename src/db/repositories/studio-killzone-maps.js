const { randomUUID } = require('node:crypto');
const { HttpError } = require('../../http/io');
const quotas = require('../../resources/quotas');

const PAGE_SIZE = 50;
const summaryColumns = `m.id, m.owner_id, u.name AS author_name, m.title,
  m.updated_at, m.published, m.revision`;
const fromMaps = 'FROM studio.killzone_maps m JOIN accounts.users u ON u.id=m.owner_id';
const notFound = () => new HttpError(404, 'Карта не найдена.');

function view(row) {
  return { id: row.id, title: row.title, author: { id: row.owner_id, name: row.author_name },
    updatedAt: row.updated_at, published: row.published, revision: row.revision };
}

async function list(client, owner, offset) {
  const where = owner == null ? 'm.published' : 'm.document IS NOT NULL AND m.owner_id=$3';
  const values = [PAGE_SIZE + 1, offset];
  if (owner != null) values.push(owner);
  const { rows } = await client.query(`SELECT ${summaryColumns} ${fromMaps} WHERE ${where}
    ORDER BY m.updated_at DESC, m.id LIMIT $1 OFFSET $2`, values);
  return { maps: rows.slice(0, PAGE_SIZE).map(view), nextOffset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null };
}

async function get(client, id, viewer) {
  const { rows: [row] } = await client.query(`SELECT ${summaryColumns}, m.document ${fromMaps}
    WHERE m.id=$1 AND m.document IS NOT NULL AND (m.published OR m.owner_id=$2)`, [id, viewer]);
  if (!row) throw notFound();
  return { ...view(row), document: row.document, owned: row.owner_id === viewer };
}

// The account's quota lock serializes creates, edits, visibility changes and deletion.
async function ownedRevision(client, owner, id, revision) {
  await quotas.lock(client, owner);
  const { rows: [previous] } = await client.query(`SELECT storage_bytes, published, revision FROM studio.killzone_maps
    WHERE id=$1 AND owner_id=$2 AND document IS NOT NULL FOR UPDATE`, [id, owner]);
  if (!previous) throw notFound();
  if (previous.revision !== revision) throw new HttpError(409, 'Карта изменилась. Откройте последнюю версию или сохраните свою копию.');
  return previous;
}

async function budgetDocument(client, owner, document, previous) {
  const limits = await quotas.limits(client, owner);
  const usage = await quotas.studioUsage(client, owner);
  const { rows: [size] } = await client.query('SELECT octet_length($1::jsonb::text) AS bytes', [document]);
  quotas.check('studioStorageBytes', limits.studioStorageBytes, usage.bytes, usage.bytes - (previous?.storage_bytes || 0) + size.bytes);
  if (!previous) {
    quotas.check('studioProjects', limits.studioProjects, usage.projects, usage.projects + 1);
    await quotas.spend(client, owner, 'studioCreateDay', 86400, '', limits);
  }
  await quotas.spend(client, owner, 'studioSaveMinute', 60, '', limits);
  await quotas.spend(client, owner, 'studioSaveHour', 3600, '', limits);
}

async function create(client, owner, document, creationId) {
  await quotas.lock(client, owner);
  if (creationId) {
    const { rows: [existing] } = await client.query(`SELECT id, document IS NULL AS deleted FROM studio.killzone_maps
      WHERE owner_id=$1 AND creation_id=$2`, [owner, creationId]);
    if (existing?.deleted) throw new HttpError(410, 'Карта удалена.');
    if (existing) return { status: 200, body: { map: await get(client, existing.id, owner) } };
  }
  await budgetDocument(client, owner, document, null);
  const id = randomUUID();
  await client.query('INSERT INTO studio.killzone_maps(id,owner_id,document,creation_id) VALUES ($1,$2,$3,$4)',
    [id, owner, document, creationId]);
  return { status: 201, body: { map: await get(client, id, owner) } };
}

async function save(client, owner, id, revision, document) {
  const previous = await ownedRevision(client, owner, id, revision);
  await budgetDocument(client, owner, document, previous);
  await client.query(`UPDATE studio.killzone_maps SET document=$3, updated_at=NOW(), revision=revision+1
    WHERE id=$1 AND owner_id=$2`, [id, owner, document]);
  return { map: await get(client, id, owner) };
}

async function publish(client, owner, id, revision, published) {
  const previous = await ownedRevision(client, owner, id, revision);
  if (published !== previous.published) {
    if (published) await quotas.spend(client, owner, 'studioPublishHour', 3600);
    await client.query(`UPDATE studio.killzone_maps SET published=$3, updated_at=NOW(), revision=revision+1
      WHERE id=$1 AND owner_id=$2`, [id, owner, published]);
  }
  return { map: await get(client, id, owner) };
}

async function remove(client, owner, id, revision) {
  await ownedRevision(client, owner, id, revision);
  // Keep the creation key so a delayed POST retry cannot bring the deleted map back.
  await client.query(`UPDATE studio.killzone_maps SET document=NULL, published=FALSE,
    updated_at=NOW(), revision=revision+1 WHERE id=$1 AND owner_id=$2`, [id, owner]);
  return { id, deleted: true };
}

module.exports = { list, get, create, save, publish, remove };
