const test = require("node:test");
const assert = require("node:assert/strict");
const { nextPatch, notesFor, prepend, selectRun, validateTarget, verifyJobs } = require("../../scripts/release");

test("release preparation retains the editorial preamble, date and all previous notes", () => {
  const version = nextPatch("1.10.99");
  assert.equal(version, "1.10.100");
  const notes = notesFor(version, { ru: ["Один", "Два"], en: ["One", "Two"] }, new Date(2026, 11, 28));
  assert.equal(notes.ru, "## 1.10.100 - 28 декабря 2026\n\n- Один\n- Два");
  assert.equal(notes.en, "## 1.10.100 - 28 December 2026\n\n- One\n- Two");
  const original = "# Log\n\nIntroduction\n\n## 1.10.99 - earlier\n\n- Entry\n";
  const updated = prepend(original, "1.10.99", notes.en);
  assert.equal(updated.replace(notes.en + "\n\n", ""), original);
  assert.throws(() => prepend(updated, "1.10.99", notes.en));
  assert.throws(() => notesFor(version, { ru: ["one"], en: [] }));
});

test("only the newest push for the exact ref and SHA can authorize the next release stage", () => {
  const run = { event: "push", head_branch: "release/1.2.3", head_sha: "current", id: 1 };
  const runs = [run, { ...run, id: 3, head_sha: "other" }, { ...run, id: 4, event: "pull_request" },
    { ...run, id: 5, head_branch: "main" }, { ...run, id: 2, conclusion: "failure" }];
  assert.equal(selectRun(runs, "current", run.head_branch).id, 2);
  assert.equal(selectRun(runs, "current", "v1.2.3"), undefined);
  assert.throws(() => validateTarget({ main: "moved" }, "current", "base", true));
  assert.throws(() => validateTarget({ main: "base" }, "current", "base", false));
  assert.throws(() => validateTarget({ main: "current", tag: "other" }, "current", "base", true));
  validateTarget({ main: "current", tag: "current" }, "current", "base", true);
});

test("a skipped smoke check or a backup for another commit cannot complete a release", () => {
  const jobs = ["Deploy tag to production", "Verify / All applications after deploy", "Create verified release database backup"]
    .map(name => ({ name, head_sha: "new", conclusion: "success" }));
  verifyJobs(jobs, "new");
  assert.throws(() => verifyJobs(jobs.slice(0, 2), "new"));
  assert.throws(() => verifyJobs([jobs[0], { ...jobs[1], conclusion: "skipped" }, jobs[2]], "new"));
  assert.throws(() => verifyJobs([...jobs.slice(0, 2), { ...jobs[2], head_sha: "old" }], "new"));
});
