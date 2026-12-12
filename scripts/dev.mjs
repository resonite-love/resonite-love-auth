import {spawn, spawnSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';
import {once} from 'node:events';
import path from 'node:path';
import os from 'node:os';
import {readFileSync} from 'node:fs';
import {parse} from 'dotenv';
import {createOAuthMetadataServer} from './oauth-metadata.mjs';

const root = path.resolve(import.meta.dirname, '..');
const port = 53440;
const metadataPort = 53441;
const {privateKey, publicKey} = generateKeyPairSync('ed25519');
const env = {...process.env,
  NODE_ENV: 'development', LOCAL_DEV_MODE: '1', PORT: String(port),
  PUBLIC_URL: 'http://127.0.0.1:' + port + '/',
  DATABASE_URL: 'postgresql://kokoauth_dev:kokoauth-dev-only@127.0.0.1:55434/kokoauth_dev',
  PRIVATE_KEY: privateKey.export({type: 'pkcs8', format: 'pem'}),
  PUBLIC_KEY: publicKey.export({type: 'spki', format: 'pem'}),
  VITE_LOCAL_DEV_MODE: '1',
};
delete env.VITE_APP_NAME;
delete env.VITE_HEADER_NAME;
const providerNames = ['RESONITE_USERNAME', 'RESONITE_PASSWORD', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'BANK_ORIGIN', 'LOCAL_MISSKEY_ORIGIN'];
try {
  const settings = parse(readFileSync(path.join(root, '.env.development.local')));
  for (const name of providerNames) if (settings[name]) env[name] = settings[name];
} catch (error) { if (error.code !== 'ENOENT') throw error; }
env.VITE_BANK_ORIGIN = env.BANK_ORIGIN ?? '';
env.VITE_LOCAL_MISSKEY_ORIGIN = env.LOCAL_MISSKEY_ORIGIN ?? '';

const children = [];
const metadata = createOAuthMetadataServer(new URL('/callback', env.PUBLIC_URL).href);
let closing = false;
function close(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) child.kill();
  metadata.server.close();
  process.exitCode = code;
}
process.on('SIGINT', () => close());
process.on('SIGTERM', () => close());
function run(command, args) {
  const result = spawnSync(command, args, {cwd: root, env, stdio: 'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + ' exited ' + result.status);
}
function watch(args) {
  const child = spawn(process.execPath, args, {cwd: root, env, stdio: 'inherit'});
  children.push(child);
  child.on('error', error => { console.error(error.message); close(1); });
  child.on('exit', code => { if (!closing) close(code ?? 1); });
}
try {
  run('docker', ['compose', '-f', 'compose.dev.yml', 'up', '-d', '--wait']);
  const prisma = path.join(root, 'node_modules/prisma/build/index.js');
  const compiler = path.join(root, 'node_modules/typescript/bin/tsc');
  run(process.execPath, [prisma, 'generate']);
  run(process.execPath, [prisma, 'migrate', 'deploy']);
  run(process.execPath, [compiler]);
  metadata.server.listen(metadataPort, '127.0.0.1');
  await once(metadata.server, 'listening');
  const tunnel = spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new',
    '-o', 'UserKnownHostsFile=' + path.join(os.tmpdir(), 'kokoauth-tunnel-known-hosts'),
    '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=30',
    '-R', '80:127.0.0.1:' + metadataPort, 'nokey@localhost.run', '--', '--output', 'json'],
    {cwd: root, stdio: ['ignore', 'pipe', 'pipe']});
  children.push(tunnel);
  const publicOrigin = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('OAuth metadata tunnel startup timed out')), 60000);
    let output = '';
    const read = chunk => {
      output += chunk.toString();
      const match = output.match(/https:\/\/[a-z0-9-]+(?:\.app)?\.lhr\.life/);
      if (match) { clearTimeout(timeout); resolve(match[0]); }
    };
    tunnel.stdout.on('data', read);
    tunnel.stderr.on('data', read);
    tunnel.once('error', error => { clearTimeout(timeout); reject(error); });
    tunnel.once('exit', code => { clearTimeout(timeout); if (!closing) reject(new Error('OAuth metadata tunnel exited: ' + code + '\n' + output)); });
  });
  env.OAUTH_CLIENT_ID = publicOrigin + '/client-metadata';
  metadata.setClientId(env.OAUTH_CLIENT_ID);
  let ready = false;
  for (let attempt = 0; attempt < 20 && !closing; attempt++) {
    try {
      const response = await fetch(env.OAUTH_CLIENT_ID, {signal: AbortSignal.timeout(5000)});
      ready = response.ok && (await response.json()).client_id === env.OAUTH_CLIENT_ID;
      if (ready) break;
    } catch { /* The tunnel may still be starting. */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!ready) throw new Error('Public OAuth metadata could not reach the dedicated metadata server');
  console.log('Local Auth: ' + env.PUBLIC_URL);
  console.log('OAuth metadata only: ' + env.OAUTH_CLIENT_ID);
  console.log('Real GridSpace / Resonite.love OAuth; independent local data.');
  tunnel.on('exit', code => {
    if (closing) return;
    if (env.LOCAL_MISSKEY_ORIGIN) {
      // The local test Misskey signs in without public metadata, so keep serving it.
      console.error('OAuth metadata tunnel stopped. GridSpace and Resonite.love sign-in need a restart; the local test Misskey keeps working.');
      return;
    }
    console.error('OAuth metadata tunnel stopped');
    close(code || 1);
  });
  watch([compiler, '--watch', '--preserveWatchOutput']);
  const watchPaths = ['win32', 'darwin'].includes(process.platform) ? ['--watch-path=./build'] : [];
  watch(['--watch', ...watchPaths, 'build/main.mjs']);
} catch (error) {
  console.error(error.message);
  close(1);
}
