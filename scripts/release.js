"use strict";
// Run on a clean commit. Supply JSON {"ru":["..."],"en":["..."]} on stdin
// with --notes to prepare and publish, or --prepare for a local-only commit.
// Plain npm run release resumes the current release branch after interruption.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");
const repo = "Journeymagne/tgtv-tournament-system";
const site = "https://ktcompanion.ru";
const backupRoot = "Y:\\Backups\\KTCompanion";
const docs = locale => "docs/documentation/" + locale + "/changelog.md";
const read = file => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const json = file => JSON.parse(read(file));
const git = (...args) => execFileSync("git", args, {
  encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
}).trim();
function check(value, message) { if (!value) throw Error(message); }
function clean() {
  check(!git("status", "--porcelain"), "Commit the intended files first. Working tree must be clean.");
}
function nextPatch(current) {
  check(/^\d+\.\d+\.\d+$/.test(current), "Expected a three-part package version");
  return current.replace(/\d+$/, n => String(Number(n) + 1));
}

function notesFor(version, input, date = new Date()) {
  return Object.fromEntries(["ru", "en"].map(locale => {
    const lines = input[locale];
    check(Array.isArray(lines) && lines.length && lines.every(line =>
      typeof line === "string" && line.trim() && !/[\r\n]/.test(line)), "Provide non-empty ru and en arrays of single-line release notes");
    const day = date.toLocaleDateString(locale === "ru" ? "ru-RU" : "en-GB",
      { year: "numeric", month: "long", day: "numeric" }).replace(/\s+г\.$/, "");
    return [locale, "## " + version + " - " + day + "\n\n" + lines.map(line => "- " + line.trim()).join("\n")];
  }));
}

function prepend(markdown, previous, note) {
  const first = markdown.search(/^## /m);
  check(first >= 0 && markdown.slice(first).startsWith("## " + previous + " "), "Changelog and previous package version disagree");
  return markdown.slice(0, first) + note + "\n\n" + markdown.slice(first);
}

function prepare(input) {
  const pkg = json("package.json"), lock = json("package-lock.json");
  const previous = pkg.version, version = nextPatch(previous);
  const notes = notesFor(version, input);
  const branch = "release/" + version;
  check(lock.version === previous && lock.packages[""].version === previous, "Package lock is out of sync");
  const files = new Map();
  pkg.version = lock.version = lock.packages[""].version = version;
  files.set("package.json", JSON.stringify(pkg, null, 2) + "\n");
  files.set("package-lock.json", JSON.stringify(lock, null, 2) + "\n");
  for (const file of ["CHANGELOG.md", docs("ru"), docs("en")]) {
    files.set(file, prepend(read(file), previous, file === docs("en") ? notes.en : notes.ru));
  }
  const registry = read("src/db/migrate.js");
  const last = [...registry.matchAll(/^  require\("\.\/migrations\/(\d+)_[^"]+"\)$/gm)].at(-1);
  check(last, "Cannot identify final migration");
  const number = Number(last[1]) + 1;
  const name = number + "_release_notes_" + version.replaceAll(".", "_");
  check(!fs.readdirSync("src/db/migrations").some(file => file.startsWith(number + "_")), "Migration number already in use");
  files.set("src/db/migrations/" + name + ".js", 'module.exports = require("../release-notes")(' +
    number + ', "' + version + '", ' + JSON.stringify(notes, null, 2) + ");\n");
  files.set("src/db/migrate.js", registry.replace(last[0], last[0] + ',\n  require("./migrations/' + name + '")'));
  for (const file of ["public/index.html", "src/http/seo.js", "public/app.js"]) {
    files.set(file, read(file).replace(/((?:tournaments-|\/calendar\.(?:js|css)\?v=))\d+\.\d+\.\d+/g, (match, prefix) => prefix + version));
  }
  if (git("branch", "--show-current") !== branch) git("switch", "-c", branch);
  for (const [file, text] of files) fs.writeFileSync(file, text);
  git("add", "--", ...files.keys());
  git("diff", "--cached", "--check");
  git("commit", "-m", "Release KT Companion " + version, "--", ...files.keys());
}

function verify(version) {
  const lock = json("package-lock.json");
  check(lock.version === version && lock.packages[""].version === version, "Package versions differ");
  const notes = {};
  for (const file of ["CHANGELOG.md", docs("ru"), docs("en")]) {
    const section = read(file).split(/^## /m)[1];
    check(section?.startsWith(version + " ") && section.includes("\n- "), "Missing release in " + file);
    if (file !== "CHANGELOG.md") notes[file === docs("ru") ? "ru" : "en"] = section.trim();
  }
  const migration = require("../src/db/migrate").MIGRATIONS.find(item => item.releaseVersion === version);
  check(migration, "Missing public release migration");
  const source = read("src/db/migrations/" + migration.version + "_" + migration.name + ".js");
  for (const section of Object.values(notes)) check(source.includes(JSON.stringify("## " + section)), "Public migration and changelog differ");
  execFileSync(process.execPath, ["scripts/sync-shared-assets.js", "--check"], { stdio: "pipe" });
  return notes;
}

function credentials() {
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
  const options = { encoding: "utf8", windowsHide: true, stdio: ["pipe", "pipe", "ignore"] };
  try { return execFileSync("gh", ["auth", "token", "--hostname", "github.com"], options).trim(); } catch {}
  try {
    return execFileSync("git", ["credential", "fill"], { ...options, input: "protocol=https\nhost=github.com\n\n",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } }).match(/^password=(.+)$/m)?.[1];
  } catch { return null; }
}

async function request(url, token) {
  for (let i = 0; ; i++) {
    try {
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(20000),
        headers: token ? { Authorization: "Bearer " + token } : { "Cache-Control": "no-cache" } });
      if (response.ok) return { body: await response.json(), headers: response.headers };
      if (response.status < 500 || i >= 3) throw Error("HTTP " + response.status + " for " + url);
    } catch (error) {
      if (i >= 3 || error.message.startsWith("HTTP ")) throw error;
    }
    await sleep(3000 * (i + 1));
  }
}

function selectRun(runs, sha, ref) {
  return runs.filter(run => run.event === "push" && run.head_sha === sha && run.head_branch === ref)
    .sort((a, b) => b.id - a.id)[0];
}

async function waitForRun(api, workflow, sha, ref) {
  const until = Date.now() + 60 * 60 * 1000;
  let run;
  while (Date.now() < until) {
    const data = await api("/workflows/" + workflow + ".yml/runs?event=push&head_sha=" + sha + "&per_page=100");
    run = selectRun(data.workflow_runs, sha, ref);
    if (run?.status === "completed") {
      const link = "https://github.com/" + repo + "/actions/runs/" + run.id;
      const { jobs } = await api("/runs/" + run.id + "/jobs?filter=latest&per_page=100");
      const failures = jobs.filter(job => ["failure", "cancelled", "timed_out"].includes(job.conclusion));
      check(run.conclusion === "success" && !failures.length, workflow + " " + run.conclusion + " " + link + " " +
        failures.map(job => job.name + " / " + (job.steps?.find(step => step.conclusion === "failure")?.name || job.conclusion)).join(", "));
      console.log("OK " + ref + " " + workflow + " " + link);
      return jobs;
    }
    await sleep(15000);
  }
  throw Error("Timed out waiting for " + workflow + " on " + ref + ". Resume with npm run release.");
}

function remoteState(branch, tag) {
  const head = "refs/heads/", ref = "refs/tags/" + tag;
  const refs = new Map(git("ls-remote", "origin", head + "main", head + branch, ref, ref + "^{}")
    .split("\n").map(line => line.split(/\s+/).reverse()));
  return { main: refs.get(head + "main"), branch: refs.get(head + branch), tag: refs.get(ref + "^{}") || refs.get(ref) };
}

function validateTarget(remote, sha, previous, ancestor) {
  check(remote.main, "No origin/main");
  if (remote.tag) {
    check(remote.tag === sha && remote.main === sha, "Release tag or main points at a different commit");
    return;
  }
  check(remote.main === previous && ancestor, "origin/main advanced. Integrate it before publishing.");
}

function verifyJobs(jobs, sha) {
  for (const name of ["Deploy tag to production", "All applications after deploy", "Create verified release database backup"]) {
    const job = jobs.find(item => item.name.endsWith(name));
    check(job?.conclusion === "success" && job.head_sha === sha, "Missing successful job on release SHA: " + name);
    console.log("OK " + name);
  }
}

async function verifyLive(sha, notes) {
  for (const locale of ["ru", "en"]) {
    const { body, headers } = await request(site + "/api/documentation/" + locale + "/changelog");
    const release = headers.get("x-kt-release");
    check(release?.endsWith("-" + sha.slice(0, 12)), "Live release mismatch: " + release);
    const entry = body.page?.markdown?.replace(/\r\n/g, "\n").split(/^## /m)[1]?.trim();
    check(body.page?.locale === locale && entry === notes[locale], "Published changelog differs: " + locale);
    console.log("OK " + locale + " changelog " + release);
  }
}

function backupComplete(folder, sha) {
  const status = path.join(folder, "last-sync.json");
  if (!fs.existsSync(status) || !json(status).retained.some(item => item.commitSha === sha)) return false;
  const snapshots = path.join(folder, "Backups");
  const complete = fs.readdirSync(snapshots, { withFileTypes: true })
    .filter(dir => dir.isDirectory() && /^\d{8}T\d{9}Z-[a-f0-9]{12}$/.test(dir.name))
    .map(dir => {
      const folder = path.join(snapshots, dir.name);
      const data = json(path.join(folder, "metadata.json"));
      check(dir.name === data.id && fs.statSync(path.join(folder, "database.dump")).size === Number(data.bytes), "Incomplete local backup " + dir.name);
      return data;
    });
  return complete.length <= 2 && complete.some(item => item.commitSha === sha);
}

function syncBackup(sha) {
  if (!backupComplete(backupRoot, sha)) {
    const script = path.join(backupRoot, "Sync-Backups.ps1");
    check(process.platform === "win32" && fs.existsSync(script), "Server backup ready. Resume on the backup PC with npm run release.");
    // When Node inherits PowerShell 7's module path, Windows PowerShell can lose Get-FileHash.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== "psmodulepath"));
    execFileSync("powershell.exe", ["-NoProfile", "-File", script, "-BackupRoot", backupRoot],
      { env, windowsHide: true, stdio: "pipe", timeout: 1800000 });
    check(backupComplete(backupRoot, sha), "Verify last-sync.json and local backups");
  }
  console.log("OK verified local backup " + sha);
}

async function publish(version, notes) {
  const branch = "release/" + version, tag = "v" + version;
  check(git("branch", "--show-current") === branch, "Switch to " + branch + " to publish");
  const origins = [git("remote", "get-url", "origin"), git("remote", "get-url", "--push", "origin")];
  check(origins.every(url => ["git@github.com:" + repo, "https://github.com/" + repo].includes(url.replace(/\.git$/, ""))), "Unexpected GitHub remote");
  const token = credentials();
  check(token, "Sign in with gh or Git Credential Manager for read access to Actions.");
  const api = async suffix => (await request("https://api.github.com/repos/" + repo + "/actions" + suffix, token)).body;
  const sha = git("rev-parse", "HEAD");
  git("fetch", "--quiet", "origin", "main", "--tags");
  const base = git("rev-parse", "origin/main");
  const remote = remoteState(branch, tag);
  const ancestor = git("merge-base", base, sha) === base;
  validateTarget(remote, sha, base, ancestor);
  if (!remote.tag) {
    check(remote.branch || base !== sha, "No new release commits");
    const previous = JSON.parse(git("show", base + ":package.json")).version;
    check(base === sha || nextPatch(previous) === version, "Release version is not the next patch of main");
    console.log("Release " + tag + " " + sha + "\n" + git("log", "--format=%h %s", base + ".." + sha));
    git("diff", "--check", base, sha);
    await api("/workflows/ci.yml");
    if (remote.branch !== sha) git("push", "origin", sha + ":refs/heads/" + branch);
    await waitForRun(api, "ci", sha, branch);
    clean();
    check(git("rev-parse", "HEAD") === sha, "Local HEAD changed");
    const current = remoteState(branch, tag);
    validateTarget(current, sha, base, ancestor);
    check(current.branch === sha, "Remote release branch changed");
    if (!current.tag) {
      if (!git("tag", "-l", tag)) git("tag", "-a", tag, sha, "-m", "KT Companion " + version);
      check(git("rev-parse", tag + "^{commit}") === sha, "Local tag mismatch");
      git("push", "--atomic", "origin", sha + ":refs/heads/main", "refs/tags/" + tag);
      console.log("OK published main and " + tag);
    }
  }
  const [deployment] = await Promise.all([waitForRun(api, "deploy", sha, tag), waitForRun(api, "ci", sha, "main")]);
  verifyJobs(deployment, sha);
  await verifyLive(sha, notes);
  syncBackup(sha);
}

async function main(args) {
  if (args.includes("--help")) {
    console.log("npm run release -- --notes  < JSON with ru and en arrays: prepare and publish\n--prepare: prepare locally from the same JSON\n--check: local verification only\nnpm run release: publish or resume the current prepared release");
    return;
  }
  check(!args.length || (args.length === 1 && ["--notes", "--prepare", "--check"].includes(args[0])), "See npm run release -- --help");
  process.chdir(path.join(__dirname, ".."));
  clean();
  if (args.includes("--notes") || args.includes("--prepare")) prepare(JSON.parse(read(0).replace(/^\uFEFF/, "")));
  const version = json("package.json").version;
  const notes = verify(version);
  clean();
  console.log("OK " + version + " package, lock, changelogs, migration and assets");
  if (!args.includes("--check") && !args.includes("--prepare")) await publish(version, notes);
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  const detail = error.stderr?.toString().trim() || error.message;
  console.error("STOP " + detail.replace(/(https:\/\/)[^/\s@]+@/g, "$1***@").slice(-900));
  process.exitCode = 1;
});

module.exports = { nextPatch, notesFor, prepend, selectRun, validateTarget, verifyJobs, backupComplete };
