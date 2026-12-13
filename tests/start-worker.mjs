import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Local test harness: serves a throwaway JWKS so the Worker's real Google
// ID-token verification runs against locally signed test tokens.
// The private key only exists in the OS temp dir for the test run.
const mode = process.argv[2];
const port = {owner:8791, anonymous:8792, outsider:8793}[mode];
if (!port) throw Error('Invalid test mode');

const keyPair = await crypto.subtle.generateKey(
  {name:'RSASSA-PKCS1-v1_5', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256'},
  true, ['sign','verify']);
const kid = 'test-' + mode;
const publicJwk = {...await crypto.subtle.exportKey('jwk', keyPair.publicKey), kid, alg:'RS256', use:'sig'};
const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
await writeFile(join(tmpdir(), 'finance-planner-test-' + mode + '-key.json'),
  JSON.stringify({kid, privateJwk}));
const jwksServer = createServer((request, response) => {
  response.writeHead(200, {'Content-Type':'application/json', 'Cache-Control':'public, max-age=3600'});
  response.end(JSON.stringify({keys:[publicJwk]}));
});
await new Promise(done => jwksServer.listen(port + 100, '127.0.0.1', done));

const config = JSON.parse(await readFile('wrangler.jsonc','utf8'));
const root = await mkdtemp(join(tmpdir(), 'finance-planner-test-'));
const file = join(root,'wrangler.json');
config.main = resolve(config.main);
config.vars = {
  GOOGLE_CLIENT_ID: 'test-client-id',
  ALLOWED_EMAIL: 'owner@example.test',
  GOOGLE_JWKS_URL: 'http://127.0.0.1:' + (port + 100) + '/certs',
  ALLOWED_ORIGINS: 'https://aichi0121.github.io,http://127.0.0.1:' + port,
};
config.d1_databases[0].migrations_dir = resolve('migrations');
await writeFile(file, JSON.stringify(config));
const cli = resolve('node_modules/.bin/wrangler');
const common = ['--config',file,'--persist-to',join(root,'db')];
const run = args => spawn(cli,[...args,...common],{stdio:'inherit',env:{...process.env,WRANGLER_SEND_METRICS:'false'}});
const code = child => new Promise((resolve,reject) => { child.on('exit',resolve); child.on('error',reject); });
const migration = run(['d1','migrations','apply','DB','--local']);
if (await code(migration) !== 0) throw Error('Local migration failed');
const worker = run(['dev','--port',String(port),'--ip','127.0.0.1','--local']);
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => worker.kill(signal));
await code(worker);
jwksServer.close();
await rm(root,{recursive:true,force:true});
