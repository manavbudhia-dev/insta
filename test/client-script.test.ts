/** scripts/client.sh writes the right files for a new client (without touching Docker). */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const script = path.resolve('scripts/client.sh');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ia-clients-'));
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(script, path.join(dir, 'scripts/client.sh'));
  fs.writeFileSync(path.join(dir, 'docker-compose.yml'), 'services: {}\n');
  fs.writeFileSync(path.join(dir, '.env'), [
    'DOMAIN=insta.zealcoder.in', 'BASE_URL=https://insta.zealcoder.in', 'META_APP_ID=123', 'META_APP_SECRET=s3cret',
    'META_CONFIG_ID=CFG', 'WEBHOOK_VERIFY_TOKEN=vt', 'GRAPH_VERSION=v27.0', 'ADMIN_PASSWORD=main-pass-123', 'LINKEDIN_CLIENT_ID=li-id-1',
  ].join('\n') + '\n');
  const run = (...args: string[]) => execFileSync('bash', [path.join(dir, 'scripts/client.sh'), ...args, '--no-start'], { cwd: dir, encoding: 'utf8' });
  return { dir, run };
}

test('client.sh add / list / password / remove', () => {
  const { dir, run } = setup();
  try {
    const out = run('add', 'kalyanakuri', '@kalyanakuri.in');
    assert.match(out, /https:\/\/kalyanakuri\.zealcoder\.in/);
    const env = fs.readFileSync(path.join(dir, 'clients/kalyanakuri/.env'), 'utf8');
    assert.match(env, /^BASE_URL=https:\/\/kalyanakuri\.zealcoder\.in$/m);
    assert.match(env, /^IG_ACCOUNT_LOCK=kalyanakuri\.in$/m);
    assert.match(env, /^WEBHOOK_CALLBACK_URL=https:\/\/insta\.zealcoder\.in\/webhook$/m);
    assert.match(env, /^META_APP_SECRET=s3cret$/m);
    assert.doesNotMatch(env, /main-pass-123/, 'clients get their own password');
    const pw = /^ADMIN_PASSWORD=(.+)$/m.exec(env)![1];
    assert.equal(pw.length, 20);
    assert.match(out, new RegExp(pw));
    assert.equal(fs.statSync(path.join(dir, 'clients/kalyanakuri/.env')).mode & 0o077, 0, 'secrets file is private');

    const compose = fs.readFileSync(path.join(dir, 'docker-compose.clients.yml'), 'utf8');
    assert.match(compose, /client-kalyanakuri:\n    image: insta-app:latest/);
    assert.match(compose, /env_file: clients\/kalyanakuri\/\.env/);
    assert.match(compose, /client-kalyanakuri-data:/);
    assert.match(fs.readFileSync(path.join(dir, 'clients/shared/caddy/client-kalyanakuri.caddy'), 'utf8'), /^kalyanakuri\.zealcoder\.in \{[\s\S]*reverse_proxy client-kalyanakuri:3000/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'clients/shared/forward.json'), 'utf8')), ['http://client-kalyanakuri:3000']);

    // Control key for the Clients page, LinkedIn app copied, and the control API closed to the internet.
    const secret = /^CONTROL_SECRET=([A-Za-z0-9]{48})$/m.exec(env)![1];
    assert.match(env, /^LINKEDIN_CLIENT_ID=li-id-1$/m);
    assert.doesNotMatch(env, /LINKEDIN_CLIENT_SECRET|ANTHROPIC_API_KEY/, 'only keys that are set are copied');
    assert.match(fs.readFileSync(path.join(dir, 'clients/shared/caddy/client-kalyanakuri.caddy'), 'utf8'), /respond \/internal\/\* 404\n\treverse_proxy/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'clients/shared/clients.json'), 'utf8')), [
      { name: 'kalyanakuri', url: 'https://kalyanakuri.zealcoder.in', internal: 'http://client-kalyanakuri:3000', ig: 'kalyanakuri.in', secret },
    ]);

    run('add', 'bakery', 'sweetbakes');
    // A client made before the Clients page existed gets a control key on the next sync.
    const benv = path.join(dir, 'clients/bakery/.env');
    fs.writeFileSync(benv, fs.readFileSync(benv, 'utf8').replace(/^CONTROL_SECRET=.*\n/m, ''));
    run('sync');
    assert.match(fs.readFileSync(benv, 'utf8'), /^CONTROL_SECRET=[A-Za-z0-9]{48}$/m);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'clients/shared/clients.json'), 'utf8')).length, 2);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'clients/shared/forward.json'), 'utf8')), ['http://client-bakery:3000', 'http://client-kalyanakuri:3000']);
    assert.match(run('list'), /bakery\s+https:\/\/bakery\.zealcoder\.in\s+@sweetbakes/);
    assert.equal(run('password', 'kalyanakuri').trim(), pw);

    assert.throws(() => run('add', 'kalyanakuri', 'x'), /already exists/);
    assert.throws(() => run('add', 'insta', 'x'), /reserved/);
    assert.throws(() => run('add', 'Bad_Name', 'x'), /name must be/);

    run('remove', 'kalyanakuri');
    assert.ok(!fs.existsSync(path.join(dir, 'clients/kalyanakuri')));
    assert.ok(!fs.existsSync(path.join(dir, 'clients/shared/caddy/client-kalyanakuri.caddy')));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'clients/shared/forward.json'), 'utf8')), ['http://client-bakery:3000']);
    run('remove', 'bakery');
    assert.match(fs.readFileSync(path.join(dir, 'docker-compose.clients.yml'), 'utf8'), /services:\n  \{\}/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('client.sh trial instances, host Caddy, and the server override', () => {
  const { dir, run } = setup();
  try {
    fs.appendFileSync(path.join(dir, '.env'), 'ANTHROPIC_API_KEY=sk-ant-1\nCADDY_MODE=host\n');
    const out = run('add', 'sweetbakes', 'sweet.bakes', '--trial', '14', '--email', 'meera@example.com', '--request', '7');
    assert.match(out, /dm, free trial for 14 days/);
    const file = path.join(dir, 'clients/sweetbakes/.env');
    const env = fs.readFileSync(file, 'utf8');
    for (const l of ['TRIAL_LENGTH_DAYS=14', 'TRIAL_APPS=dm', 'ALERT_EMAIL=meera@example.com', 'TRIAL_REQUEST_ID=7', 'TRIAL_CONTACT=hello@zealcoder.in']) assert.match(env, new RegExp(`^${l}$`, 'm'));
    assert.doesNotMatch(env, /ANTHROPIC/, 'a trial does not spend the AI credit');
    assert.equal(fs.statSync(file).mode & 0o077, 0);
    const port = /^CLIENT_HOST_PORT=(\d+)$/m.exec(env)![1];
    assert.match(fs.readFileSync(path.join(dir, 'clients/shared/caddy/client-sweetbakes.caddy'), 'utf8'), new RegExp(`reverse_proxy 127\\.0\\.0\\.1:${port}\n`));
    assert.match(fs.readFileSync(path.join(dir, 'docker-compose.clients.yml'), 'utf8'), new RegExp(`mem_limit: 512m[\\s\\S]*- "127\\.0\\.0\\.1:${port}:3000"`));
    // The same request may finish a half-done setup, with the same password; another one may not take the name.
    run('add', 'sweetbakes', 'sweet.bakes', '--trial', '14', '--request', '7');
    assert.equal(fs.readFileSync(file, 'utf8'), env);
    assert.throws(() => run('add', 'sweetbakes', 'x', '--trial', '14', '--request', '8'), /already exists/);
    run('add', 'paid', 'paid');
    const paid = fs.readFileSync(path.join(dir, 'clients/paid/.env'), 'utf8');
    assert.match(paid, /ANTHROPIC_API_KEY=sk-ant-1/);
    assert.doesNotMatch(paid, /TRIAL/);
    assert.notEqual(/^CLIENT_HOST_PORT=(\d+)$/m.exec(paid)![1], port);
    assert.throws(() => run('add', 'x1', 'x', '--trial', 'abc'), /number of days/);
    assert.throws(() => run('add', 'x1', 'x', '--email', 'a$(id)@b'), /email/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('client.sh trials: approved requests become instances, and a link that does not open is not emailed', () => {
  const { dir } = setup();
  try {
    fs.writeFileSync(path.join(dir, 'docker-compose.override.yml'), 'services: {}\n');
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const sh = (n: string, body: string) => fs.writeFileSync(path.join(bin, n), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    // Stand-ins for Docker and curl: "next" hands out two requests, then nothing.
    sh('docker', `echo "$*" >>"${dir}/docker.log"
case "$*" in
  *"trialcli.js next") n=$(cat "${dir}/n" 2>/dev/null || echo 0); echo $((n+1)) >"${dir}/n"
    [ $n = 0 ] && printf '7\\tgood\\tgood.ig\\tg@example.com\\t14\\tdm\\n'
    [ $n = 1 ] && printf '8\\tnodns\\tnodns\\tn@example.com\\t14\\tdm\\n'; true ;;
  *"trialcli.js "*) echo "STDIN $(cat)" >>"${dir}/docker.log" ;;
esac`);
    sh('curl', 'case "$*" in *good*) exit 0 ;; *) exit 6 ;; esac');
    const out = execFileSync('bash', [path.join(dir, 'scripts/client.sh'), 'trials'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TRIAL_WAIT_TRIES: '1', TRIAL_WAIT_SLEEP: '0' } });
    assert.match(out, /ready: https:\/\/good\.zealcoder\.in/);
    assert.match(out, /not reachable/);
    const lines = fs.readFileSync(path.join(dir, 'docker.log'), 'utf8');
    const pw = /^ADMIN_PASSWORD=(.+)$/m.exec(fs.readFileSync(path.join(dir, 'clients/good/.env'), 'utf8'))![1];
    assert.match(lines, new RegExp(`ready 7 https://good\\.zealcoder\\.in\nSTDIN ${pw}\n`));
    assert.match(lines, /failed 8\nSTDIN https:\/\/nodns\.zealcoder\.in does not open yet/);
    assert.match(lines, /-f docker-compose\.yml -f docker-compose\.clients\.yml -f docker-compose\.override\.yml up -d app client-good/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('client.sh trials: an account deleted by its owner is purged, volume included, and only then reported', () => {
  const { dir, run } = setup();
  try {
    run('add', 'leaving', 'leaving.ig');
    run('add', 'staying', 'staying.ig');
    const bin = path.join(dir, 'bin'), logFile = path.join(dir, 'docker.log');
    fs.mkdirSync(bin);
    const docker = (rm: string) => fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/bash
echo "$*" >>"${logFile}"
case "$*" in
  *"trialcli.js due-deletion") echo leaving ;;
  *"ps -aq client-leaving") echo c0ntainer ;;
  "inspect -f "*c0ntainer) echo realproject_client-leaving-data ;;
  "volume rm "*) ${rm} ;;
esac
exit 0
`, { mode: 0o755 });
    const trials = () => execFileSync('bash', [path.join(dir, 'scripts/client.sh'), 'trials'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    // The volume cannot be deleted: nothing is forgotten or reported, so the next minute tries again.
    docker('exit 1');
    assert.throws(trials);
    assert.ok(fs.existsSync(path.join(dir, 'clients/leaving/.env')));
    assert.doesNotMatch(fs.readFileSync(logFile, 'utf8'), /trialcli\.js deleted/);
    assert.match(fs.readFileSync(logFile, 'utf8'), /up -d client-leaving/, 'runs again, so it can be asked again');
    docker('true');
    trials();
    const log = fs.readFileSync(logFile, 'utf8');
    assert.match(log, /volume rm realproject_client-leaving-data[\s\S]*trialcli\.js deleted leaving/);
    assert.ok(!fs.existsSync(path.join(dir, 'clients/leaving')));
    assert.ok(fs.existsSync(path.join(dir, 'clients/staying/.env')));
    assert.doesNotMatch(log, /rm -sf client-staying/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
