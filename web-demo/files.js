const prefix='daily-flashcard-demo-file:';
const normalize=path=>String(path??'').replaceAll('\\','/').replace(/\/+$/,'');
export const mkdir=async()=>{};
export async function lstat(path){
  const key=normalize(path);
  const store=globalThis.localStorage;
  if(store?.getItem?.(prefix+key)!=null)return {isFile:()=>true,isDirectory:()=>false,isSymbolicLink:()=>false};
  const dirPrefix=`${prefix}${key}/`;
  for(const k of Object.keys(store||{}))if(k.startsWith(dirPrefix))return {isFile:()=>false,isDirectory:()=>true,isSymbolicLink:()=>false};
  throw Object.assign(new Error('Missing demo file'),{code:'ENOENT'});
}
// Demo storage has no symbolic links, so both lookups have identical results.
export { lstat as stat };
export async function readdir(path,options){
  const dirPrefix=`${prefix}${normalize(path)}/`;
  const seen=new Map();
  for(const k of Object.keys(globalThis.localStorage||{})){
    if(!k.startsWith(dirPrefix))continue;
    const rest=k.slice(dirPrefix.length);
    if(!rest)continue;
    const slash=rest.indexOf('/');
    const name=slash===-1?rest:rest.slice(0,slash);
    const isDir=slash!==-1;
    if(!seen.has(name)||isDir)seen.set(name,isDir);
  }
  if(!seen.size)throw Object.assign(new Error('Missing demo directory'),{code:'ENOENT'});
  const names=[...seen.keys()].sort();
  if(options?.withFileTypes)return names.map(name=>({name,isFile:()=>!seen.get(name),isDirectory:()=>seen.get(name),isSymbolicLink:()=>false}));
  return names;
}
export async function readFile(path){let value=localStorage.getItem(prefix+path);if(value===null && path==='/demo/study/board.json'){value=JSON.stringify(sampleBoard());localStorage.setItem(prefix+path,value);}if(value===null)throw Object.assign(new Error('Missing demo file'),{code:'ENOENT'});return value;}
export async function writeFile(path,value){localStorage.setItem(prefix+path,value);}
export const open=async(path)=>({writeFile:(content)=>writeFile(path,typeof content==='string'?content:String(content)),sync:async()=>{},close:async()=>{}});
export async function rename(from,to){await writeFile(to,await readFile(from));await rm(from);}
export async function rm(path){localStorage.removeItem(prefix+path);}
export const homedir=()=>'/demo', hostname=()=>'demo', totalmem=()=>8*1024*1024*1024;
export const tmpdir=()=>{throw new Error('Temporary files require the installed plugin.');};
const queues=new Map();
export default {async lock(key){const prior=queues.get(key)||Promise.resolve();let release;const pending=new Promise(resolve=>{release=resolve;});queues.set(key,prior.then(()=>pending));await prior;return release;}};
import { sampleBoard } from './board-seed.js';
