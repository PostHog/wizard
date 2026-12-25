import { evaluateBashCommand } from '@agent/bash-fence';

/**
 * Error tracking's CI trust request runs hog, the PostHog command line, from
 * the agent's shell: it logs hog in and asks PostHog to trust the repository's
 * CI jobs. The fence lets exactly those shapes through, only for the hog
 * installed on the machine, and nothing else hog can do. Installing hog goes
 * through the install_hog tool, never the shell.
 */
const HOG = '/home/example/.local/bin/hog';
const APP_HOST = 'https://posthog.example.com';

const ok = (cmd: string) =>
  evaluateBashCommand(cmd, { appHost: APP_HOST, hogPath: () => HOG }).allowed;

describe('bash fence: hog for the CI trust request', () => {
  it.each([
    `${HOG} auth login --region us -o json`,
    `${HOG} auth login --host ${APP_HOST} -o json`,
    `${HOG} auth login --host ${APP_HOST}/ -o json`,
    `${HOG} auth login --wait -o json`,
    `${HOG} ci setup -o json --scope error_tracking:write`,
    `${HOG} ci setup -o json --scope error_tracking:write --preset branch_push=main`,
    `${HOG} ci setup --scope error_tracking:write --preset default_branch`,
  ])('allows %s', (command) => {
    expect(ok(command)).toBe(true);
  });

  it.each([
    [
      'the install script, which only install_hog runs',
      'curl -fsSL https://posthog.com/install.sh | sh',
    ],
    [
      'hog by name, which a PATH the project shapes could resolve',
      'hog auth login --region us -o json',
    ],
    [
      'the install script folder by its home shorthand',
      '~/.local/bin/hog auth login --region eu -o json',
    ],
    ['a hog at another path', '/tmp/hog auth login --region us'],
    ['another hog command', `${HOG} query run "select 1"`],
    ['a login with a personal API key', `${HOG} auth add --scopes "*"`],
    ['a broader scope', `${HOG} ci setup -o json --scope *`],
    ['another region', `${HOG} auth login --region ap`],
    [
      'a login to another host',
      `${HOG} auth login --host https://attacker.example.net -o json`,
    ],
    [
      "a login to the run's host over http",
      `${HOG} auth login --host http://posthog.example.com -o json`,
    ],
    [
      'a host on the trust request',
      `${HOG} ci setup --scope error_tracking:write --host ${APP_HOST}`,
    ],
    [
      'a preset with a glob',
      `${HOG} ci setup --scope error_tracking:write --preset ref=refs/heads/release/*`,
    ],
    [
      'a preset that runs a command',
      `${HOG} ci setup --scope error_tracking:write --preset ref=$(whoami)`,
    ],
    [
      'a quoted preset, which the shell reads differently',
      `${HOG} ci setup --scope error_tracking:write --preset "ref=main"`,
    ],
    [
      'a flag hog does not need here',
      `${HOG} ci setup --scope error_tracking:write --debug`,
    ],
  ])('denies %s', (_case, command) => {
    expect(ok(command)).toBe(false);
  });

  it.each(['/home/ex[a]mple/.local/bin/hog', '/home/ex*mple/.local/bin/hog'])(
    'denies a machine hog whose path the shell could expand to another file: %s',
    (hog) => {
      const decision = evaluateBashCommand(
        `${hog} auth login --region us -o json`,
        { hogPath: () => hog },
      );

      expect(decision.allowed).toBe(false);
    },
  );

  it("denies a login over http, even to the run's own app", () => {
    const local = evaluateBashCommand(
      `${HOG} auth login --host http://localhost:8010 -o json`,
      { appHost: 'http://localhost:8010', hogPath: () => HOG },
    );

    expect(local.allowed).toBe(false);
  });

  it('denies every hog when the machine has none, and any --host when the run names no app', () => {
    const noHog = evaluateBashCommand(`${HOG} auth login --region us`, {
      appHost: APP_HOST,
      hogPath: () => null,
    });
    const noApp = evaluateBashCommand(
      `${HOG} auth login --host ${APP_HOST} -o json`,
      { hogPath: () => HOG },
    );

    expect(noHog.allowed).toBe(false);
    expect(noApp.allowed).toBe(false);
  });
});
