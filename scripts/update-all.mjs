#!/usr/bin/env node
// Updates every tool in one go:  npm run update
//
//   todoist-to-calendar       pull main, install packages, build dist/
//   youtube-playlist-manager  pull main
//   gcal-plus                 pull main, push it to Apps Script, put the new version live
//
// Chrome gives a script no way to reload an unpacked extension, so it ends with
// the list of extensions to reload by hand.
//
// It never touches a folder that is on another branch or has uncommitted edits.
// It remembers two things about gcal-plus, in that folder's own .git/config:
// tools.deployed (the commit that is live) and tools.deployment (which web app).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLASP = ["--yes", "@google/clasp@3"];
const APP_FILES = ["code.js", "index.html", "styles.html", "client.html", "appsscript.json"];

/** A problem with one tool. The others still get updated. */
class Skip extends Error {}

/** Runs a command and returns what it printed. A failure becomes a Skip with its last lines. */
function run(cwd, command, args) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" });
  if (result.error) throw new Skip(`${command} could not start: ${result.error.message}`);
  if (result.status !== 0) {
    const output = `${result.stdout}\n${result.stderr}`.split("\n").filter((line) => line.trim() && !line.startsWith("npm notice"));
    throw new Skip([`"${[command, ...args].join(" ")}" failed:`, ...output.slice(-6)].join("\n    "));
  }
  return result.stdout.trim();
}

const git = (cwd, ...args) => run(cwd, "git", args);
const remembered = (cwd, key) => spawnSync("git", ["config", "--local", `tools.${key}`], { cwd, encoding: "utf8" }).stdout.trim();

/** Next to this folder, or one folder over (extensions/… and projects/…). */
function findFolder(name) {
  const parent = path.dirname(here);
  const grandparent = path.dirname(parent);
  let cousins = [];
  try {
    cousins = readdirSync(grandparent, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => path.join(grandparent, entry.name));
  } catch {
    // Not readable: only look next to this folder.
  }
  const found = [parent, ...cousins].map((dir) => path.join(dir, name)).find((dir) => existsSync(path.join(dir, ".git")));
  if (!found) throw new Skip(`folder not found near ${here}`);
  return found;
}

/** Brings main up to date. Returns true when something new came in. */
function pull(cwd) {
  const branch = git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
  if (branch !== "main") throw new Skip(`this folder is on "${branch}", not main. Run "git switch main" in ${cwd}`);
  if (git(cwd, "status", "--porcelain", "--untracked-files=no")) throw new Skip(`${cwd} has edits that aren't committed`);
  const before = git(cwd, "rev-parse", "HEAD");
  git(cwd, "pull", "--ff-only", "--quiet", "origin", "main");
  return git(cwd, "rev-parse", "HEAD") !== before;
}

async function ask(question) {
  if (!process.stdin.isTTY) return "";
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await prompt.question(question)).trim();
  } finally {
    prompt.close();
  }
}

function updateTodoistToCalendar() {
  const changed = pull(here);
  run(here, "npm", ["ci"]); // always: you may have pulled a new package by hand
  const built = run(here, "npm", ["run", "build"]);
  if (built.includes("client ID not set")) return { note: "built, but without a Google client ID. Add it to .env (see the README) and run this again", reload: true };
  return { note: changed ? "updated and built" : "already up to date, built again", reload: true };
}

function updateYouTube() {
  const changed = pull(findFolder("youtube-playlist-manager"));
  return { note: changed ? "updated" : "already up to date", reload: changed };
}

/** The web app to update. Apps Script always lists an extra one without a version, which is the editor's test link. */
async function chooseDeployment(cwd) {
  const listed = JSON.parse(run(cwd, "npx", [...CLASP, "--json", "list-deployments"])).filter((item) => item.versionNumber);
  const known = remembered(cwd, "deployment");
  if (listed.some((item) => item.deploymentId === known)) return known;
  if (listed.length === 0) throw new Skip("no web app yet. Make one in the script editor (Deploy > New deployment), then run this again");
  let chosen = listed[0];
  if (listed.length > 1) {
    console.log("\n  gcal-plus has more than one web app. Which one do you use? Its ID is in the address, after /s/.");
    listed.forEach((item, index) => console.log(`    ${index + 1}. ${item.deploymentId}  version ${item.versionNumber}  ${item.description ?? ""}`));
    chosen = listed[Number(await ask("  Number: ")) - 1];
    if (!chosen) throw new Skip("no web app chosen, so nothing was sent");
  }
  git(cwd, "config", "--local", "tools.deployment", chosen.deploymentId);
  return chosen.deploymentId;
}

async function updateGcalPlus() {
  const cwd = findFolder("gcal-plus");
  pull(cwd);
  const head = git(cwd, "rev-parse", "HEAD");
  const live = remembered(cwd, "deployed");
  if (live && spawnSync("git", ["diff", "--quiet", live, head, "--", ...APP_FILES], { cwd }).status === 0) return { note: "already live" };

  if (!existsSync(path.join(cwd, ".clasp.json"))) {
    throw new Skip(`pulled, but not connected to Apps Script yet. Once, in ${cwd}:\n    npx @google/clasp login\n    echo '{"scriptId":"YOUR_SCRIPT_ID"}' > .clasp.json   (Script ID: script editor > Project Settings)`);
  }
  if (!JSON.parse(run(cwd, "npx", [...CLASP, "--json", "show-authorized-user"])).loggedIn) throw new Skip(`pulled, but not signed in. Run "npx @google/clasp login", then run this again`);
  const deployment = await chooseDeployment(cwd);
  if (!live) {
    const answer = await ask("\n  First time: this replaces the gcal-plus code in the Apps Script editor with main and puts it live. Continue? (y/N) ");
    if (!/^y(es)?$/i.test(answer)) throw new Skip("pulled, but not put live, because you didn't confirm it");
  }
  // --force: main's appsscript.json wins too, without a second question.
  run(cwd, "npx", [...CLASP, "push", "--force"]);
  run(cwd, "npx", [...CLASP, "update-deployment", deployment, "--description", `main ${head.slice(0, 7)}`]);
  git(cwd, "config", "--local", "tools.deployed", head);
  return { note: "new version is live. Refresh its tab" };
}

const tools = [
  { name: "Todoist → Calendar", update: updateTodoistToCalendar, refresh: "Google Calendar and Todoist" },
  { name: "YouTube playlists", update: updateYouTube, refresh: "YouTube" },
  { name: "gcal-plus", update: updateGcalPlus },
];

const reload = [];
for (const tool of tools) {
  try {
    const { note, reload: needsReload } = await tool.update();
    console.log(`✓ ${tool.name}: ${note}`);
    if (needsReload) reload.push(tool);
  } catch (error) {
    if (!(error instanceof Skip)) throw error;
    console.log(`✗ ${tool.name}: ${error.message}`);
    process.exitCode = 1;
  }
}
if (reload.length) {
  console.log("\nNow in chrome://extensions, click the reload icon on:");
  for (const tool of reload) console.log(`  ${tool.name}, then refresh ${tool.refresh}`);
}
