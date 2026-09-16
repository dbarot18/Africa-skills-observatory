/* eslint-disable -- Reference copy of the pre-Postgres dashboard, kept so the
   information it displayed is not lost. Not executed; it targets the removed
   JSONL/filesystem store (data/company-profiles, data/dataset, data/artifacts). */
import {createServer} from 'node:http';
import {readFile,readdir,stat,appendFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url)),port=Number(process.env.VERIFY_PORT||3001);
let active=false,lastExit=null;
const clean=s=>s.replace(/(?:sk-|tml-)[\w-]+/g,'[redacted]');
async function json(file,fallback=null){try{return JSON.parse(await readFile(file,'utf8'));}catch{return fallback}}
async function latestScreen(){
  let latest=null;const base=path.join(root,'data/artifacts');
  for(const run of await readdir(base).catch(()=>[]))if(/^[a-f0-9-]{36}$/.test(run))for(const job of await readdir(path.join(base,run)).catch(()=>[]))if(/^[a-f0-9]{24}$/.test(job)){
    const folder=path.join(base,run,job),file=path.join(folder,'actions.jsonl');
    try{
      const modified=(await stat(file)).mtimeMs;
      if(latest&&latest.modified>=modified)continue;
      const events=(await readFile(file,'utf8')).trim().split('\n').flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
      const proof=events.filter(e=>e.event==='capture'&&e.purpose==='company_evidence'&&e.screenshot).at(-1);
      latest={modified,companyId:job,events:events.slice(-60),url:proof?`/screens/${run}/${job}/${path.basename(proof.screenshot)}`:null,websiteName:proof?new URL(proof.url).hostname:null,sourceUrl:proof?.url??null};
    }catch{}
  }
  return latest;
}
// NOTE: this legacy server targets the removed JSONL/filesystem store
// (data/company-profiles, data/dataset, data/artifacts). It is kept as a
// reference for the information the current UI must carry, not as running code.
