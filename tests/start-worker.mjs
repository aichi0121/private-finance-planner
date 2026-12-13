import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const mode = process.argv[2];
const port = {owner:8791, anonymous:8792, outsider:8793}[mode];
if (!port) throw Error('Invalid test mode');
const config = JSON.parse(await readFile('wrangler.jsonc','utf8'));
const root = await mkdtemp(join(tmpdir(), 'finance-planner-test-'));
const file = join(root,'wrangler.json');
config.main = resolve(config.main);
config.vars = {ACCESS_AUD:'fixture-audience', ACCESS_EMAIL:'owner@example.test'};
config.d1_databases[0].migrations_dir = resolve('migrations');
if (mode !== 'anonymous') config.access = {dev:{aud:'fixture-audience',
  identity:{email:mode === 'owner' ? 'owner@example.test' : 'outsider@example.test'}}};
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
await rm(root,{recursive:true,force:true});
