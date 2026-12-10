import {createHash} from 'node:crypto';
import {readFile,writeFile,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const DEFAULT_ORIGINS=['http://127.0.0.1:4318','http://localhost:4318'];
const DEFAULT_CONNECTABLE_MATCHES=['http://127.0.0.1/*','http://localhost/*'];

function parseExtraOrigins(argv){
  const extras=[];
  for(let i=0;i<argv.length;i++){
    const arg=argv[i];
    if(arg==='--origin'&&argv[i+1]){extras.push(argv[++i]);}
    else if(arg.startsWith('--origin=')){extras.push(arg.slice('--origin='.length));}
  }
  const validated=[];
  for(const raw of extras){
    const url=new URL(raw);
    const isLoopback=['127.0.0.1','localhost'].includes(url.hostname);
    if(url.pathname!=='/'||url.search||url.hash){
      throw new Error(`Invalid --origin (must have no path, query, or hash): ${raw}`);
    }
    if(!isLoopback&&url.protocol!=='https:'){
      throw new Error(`Non-loopback --origin must use https://: ${raw}`);
    }
    validated.push(url.origin);
  }
  return validated;
}

const root=new URL('../',import.meta.url),dest=new URL('extension/manifest.json',root);
const manifest=JSON.parse(await readFile(dest,'utf8'));
const {key}=manifest;
const id=[...createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32)].map(n=>String.fromCharCode(97+parseInt(n,16))).join('');
const extraOrigins=parseExtraOrigins(process.argv.slice(2));
const allowedOrigins=[...new Set([...DEFAULT_ORIGINS,...extraOrigins])];
const connectableMatches=[...new Set([...DEFAULT_CONNECTABLE_MATCHES,...extraOrigins.map(origin=>`${origin}/*`)])];

manifest.externally_connectable.matches=connectableMatches;

await writeFile(dest,JSON.stringify(manifest,null,2)+'\n');
await writeFile(new URL('extension/origins.mjs',root),`export const ALLOWED_ORIGINS = ${JSON.stringify(allowedOrigins,null,2)};\n`);
await copyFile(new URL('client.mjs',root),new URL('extension/client.mjs',root));
await copyFile(new URL('aoc-client.mjs',root),new URL('extension/aoc-client.mjs',root));
await writeFile(new URL('public/extension-config.js',root),`// Public extension ID; not a credential.\nexport const extensionId='${id}';\n`);
console.log(`Unpacked extension: ${fileURLToPath(new URL('extension/',root))}\nExtension ID: ${id}\nAllowed origins: ${allowedOrigins.join(', ')}`);
