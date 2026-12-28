// Runs the real script on throwaway git repositories, with stand-ins for npm and npx.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import process from "node:process";
import { afterEach, beforeEach, expect, it } from "vitest";

let root: string;
const mac = () => `${root}/mac`;
const ext = () => `${mac()}/extensions/todoist-to-calendar`;
const gcal = () => `${mac()}/projects/gcal-plus`;
const calls = (): string[] => (existsSync(`${root}/calls`) ? readFileSync(`${root}/calls`, "utf8").trim().split("\n") : []);

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
}

/** A remote with one commit, and a clone of it at `at`. */
function repo(name: string, at: string, files: Record<string, string>) {
  const seed = `${root}/seed/${name}`;
  mkdirSync(seed, { recursive: true });
  git(seed, "init", "-q", "-b", "main");
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(`${seed}/${file}`.replace(/\/[^/]*$/, ""), { recursive: true });
    writeFileSync(`${seed}/${file}`, text);
  }
  git(seed, "add", "-A");
  git(seed, "commit", "-qm", "one");
  git(root, "clone", "-q", seed, at);
}

function publish(name: string, file: string, text: string) {
  writeFileSync(`${root}/seed/${name}/${file}`, text);
  git(`${root}/seed/${name}`, "add", "-A");
  git(`${root}/seed/${name}`, "commit", "-qm", "two");
}

function command(name: string, body: string) {
  writeFileSync(`${root}/bin/${name}`, `#!/bin/sh\necho "${name} $*" >> "${root}/calls"\n${body}\n`);
  chmodSync(`${root}/bin/${name}`, 0o755);
}

const deployments = (list: unknown[]) =>
  command("npx", `case "$*" in *list-deployments*) echo '${JSON.stringify(list)}';; *show-authorized-user*) echo '{"loggedIn":true}';; esac`);

const update = () => {
  const { stdout, stderr, status } = spawnSync("node", ["scripts/update-all.mjs"], { cwd: ext(), encoding: "utf8", env: { ...process.env, PATH: `${root}/bin:${process.env.PATH}` } });
  return { out: stdout + stderr, status };
};

beforeEach(() => {
  root = mkdtempSync(`${tmpdir()}/update-all-`);
  mkdirSync(`${root}/bin`);
  mkdirSync(`${mac()}/extensions`, { recursive: true });
  mkdirSync(`${mac()}/projects`, { recursive: true });
  repo("todoist-to-calendar", ext(), { "scripts/update-all.mjs": readFileSync(`${process.cwd()}/scripts/update-all.mjs`, "utf8") });
  repo("youtube-playlist-manager", `${mac()}/extensions/youtube-playlist-manager`, { "manifest.json": "{}" });
  repo("gcal-plus", gcal(), { "code.js": "1", "README.md": "1" });
  command("npm", `echo "Google client ID included"`);
  deployments([{ deploymentId: "HEAD_ID" }, { deploymentId: "LIVE_ID", versionNumber: 3 }]);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("updates everything, and puts gcal-plus live only when its app files changed", () => {
  writeFileSync(`${gcal()}/.clasp.json`, "{}");
  git(gcal(), "config", "--local", "tools.deployed", git(gcal(), "rev-parse", "HEAD").trim());
  publish("youtube-playlist-manager", "manifest.json", `{"a":1}`);
  publish("gcal-plus", "README.md", "2");

  const first = update();
  expect(first.status).toBe(0);
  expect(first.out).toContain("✓ YouTube playlists: updated");
  expect(first.out).toContain("✓ gcal-plus: already live");
  expect(first.out).toMatch(/reload icon on:\n {2}Todoist → Calendar.*\n {2}YouTube playlists/);
  expect(calls()).toEqual(["npm ci", "npm run build"]);

  publish("gcal-plus", "code.js", "2");
  const second = update();
  expect(second.out).toContain("✓ gcal-plus: new version is live");
  expect(second.out).not.toContain("  YouTube playlists, then");
  expect(calls().slice(-2)).toEqual([
    "npx --yes @google/clasp@3 push --force",
    expect.stringMatching(/^npx --yes @google\/clasp@3 update-deployment LIVE_ID --description main [0-9a-f]{7}$/),
  ]);
  expect(update().out).toContain("✓ gcal-plus: already live");
});

it("sends nothing to Apps Script the first time without a yes, or without a chosen web app", () => {
  expect(update().out).toContain("not connected to Apps Script yet");
  writeFileSync(`${gcal()}/.clasp.json`, "{}");
  const unconfirmed = update();
  expect(unconfirmed.status).toBe(1);
  expect(unconfirmed.out).toContain("not put live, because you didn't confirm it");

  git(gcal(), "config", "--local", "--unset", "tools.deployment");
  deployments([{ deploymentId: "A", versionNumber: 1 }, { deploymentId: "B", versionNumber: 2 }]);
  expect(update().out).toContain("no web app chosen");
  expect(calls().join("\n")).not.toMatch(/push|update-deployment/);
});

it("leaves edited folders and other branches alone, and still updates the rest", () => {
  writeFileSync(`${gcal()}/code.js`, "my edit");
  git(`${mac()}/extensions/youtube-playlist-manager`, "switch", "-qc", "mine");
  const { out, status } = update();
  expect(status).toBe(1);
  expect(out).toContain("✓ Todoist → Calendar");
  expect(out).toContain(`✗ YouTube playlists: this folder is on "mine", not main`);
  expect(out).toContain("has edits that aren't committed");
  expect(readFileSync(`${gcal()}/code.js`, "utf8")).toBe("my edit");
});

it("does not count a failed push as live", () => {
  writeFileSync(`${gcal()}/.clasp.json`, "{}");
  git(gcal(), "config", "--local", "tools.deployed", git(gcal(), "rev-parse", "HEAD").trim());
  publish("gcal-plus", "code.js", "2");
  command("npx", `case "$*" in *list-dep*) echo '[{"deploymentId":"L","versionNumber":1}]';; *show-auth*) echo '{"loggedIn":true}';; *push*) echo "Apps Script API is off" >&2; exit 1;; esac`);
  expect(update().out).toContain("Apps Script API is off");
  expect(calls().join("\n")).not.toContain("update-deployment");
  expect(update().out).toContain("✗ gcal-plus");
});
