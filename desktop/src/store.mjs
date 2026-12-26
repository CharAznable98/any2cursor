import {mkdir,rm,copyFile,constants} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {serializeManifest,parseManifest,manifestBytes} from '../../review/manifest.mjs';
import {maxBytes} from '../../review/files.mjs';
import {atomicWrite,boundedRead,fingerprint} from './files.mjs';
import {checkPreferences,defaults} from './preferences.mjs';

const maxIndex=1024*1024;
const digest=id=>typeof id==='string'&&/^[0-9a-f]{64}$/.test(id);
const entryId=key=>typeof key==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(key);
function describe(work){
  return {mode:work.position?.mode,bindings:Object.keys(work.events??{}).length,rules:work.rules?.length??0};
}
function checkedEntry({key,model,manifest,title,mode,bindings,rules}){
  if(!entryId(key)||!digest(model)||!digest(manifest)||typeof title!=='string'||!title.trim()||title.length>192)
    throw new Error('本地作品索引无效。');
  const details=['attach','follow','fixed'].includes(mode)&&Number.isInteger(bindings)&&bindings>=1&&bindings<=64&&
    Number.isInteger(rules)&&rules>=0&&rules<=64?{mode,bindings,rules}:{};
  return {key,model,manifest,title,...details};
}
function decodeIndex(data){
  const state=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
  if(!state||typeof state!=='object')throw new Error('本地作品索引无效。');
  // Older builds used one embedded JSON string alongside a GLB hash.
  // Stage its manifest in memory. The first successful save migrates it.
  if(!Object.hasOwn(state,'entries')&&Object.hasOwn(state,'model')){
    if(!digest(state.model)||typeof state.json!=='string')throw new Error('本地模型索引无效。');
    const bytes=new TextEncoder().encode(state.json);
    const work=parseManifest(bytes);
    const entry=checkedEntry({key:randomUUID(),title:work.title,model:state.model,manifest:fingerprint(bytes),...describe(work)});
    return {entries:[entry],active:entry.key,prefs:checkPreferences(state.prefs),legacy:bytes};
  }
  if(!Array.isArray(state.entries))throw new Error('本地作品索引无效。');
  const entries=state.entries.map(checkedEntry);
  const keys=new Set(entries.map(e=>e.key));
  if(keys.size!==entries.length||(state.active!==null&&!keys.has(state.active)))
    throw new Error('本地作品索引无效。');
  return {entries,active:state.active,prefs:checkPreferences(state.prefs)};
}

// A library entry identifies an editable work. A model hash only identifies
// the GLB. Different works may share it while keeping independent mappings.
export function createStore(folder){
  const stateFile=join(folder,'desktop.json');
  const modelFile=id=>join(folder,'models',id+'.glb');
  const manifestFile=id=>join(folder,'manifests',id+'.json');
  let entries=[],active=null,prefs=defaults,legacy,damaged=false;
  function find(key){
    const item=entries.find(e=>e.key===key);
    if(!item)throw new Error('找不到该作品，请重新导入。');
    return item;
  }
  async function read(key){
    const item=find(key);
    const json=legacy??await boundedRead(manifestFile(item.manifest),manifestBytes);
    if(fingerprint(json)!==item.manifest)throw new Error('本地清单不完整，请重新导入作品。');
    const bytes=await boundedRead(modelFile(item.model),maxBytes);
    if(fingerprint(bytes)!==item.model)throw new Error('本地模型不完整，请重新导入作品。');
    return {bytes,json};
  }
  async function commit(next,nextKey,settings){
    const nextPrefs=checkPreferences(settings);
    const payload=JSON.stringify({prefs:nextPrefs,active:nextKey,entries:next});
    if(Buffer.byteLength(payload)>maxIndex)throw new Error('作品库已满，请先导出并移除不常用的作品。');
    if(damaged)await copyFile(stateFile,join(folder,'desktop-backup-'+randomUUID()+'.json'),constants.COPYFILE_EXCL);
    if(legacy&&next.some(e=>e.manifest===entries[0].manifest))
      await atomicWrite(manifestFile(entries[0].manifest),legacy);
    // This single rename is the commit point for selection, edits and prefs.
    await atomicWrite(stateFile,payload);
    const previous=entries;
    entries=next;active=nextKey;prefs=nextPrefs;legacy=undefined;damaged=false;
    // Only retire blobs referenced by the old index, never arbitrary files.
    const models=new Set(next.map(e=>e.model)),manifests=new Set(next.map(e=>e.manifest));
    for(const item of previous){
      if(!models.has(item.model))await rm(modelFile(item.model),{force:true}).catch(()=>{});
      if(!manifests.has(item.manifest))await rm(manifestFile(item.manifest),{force:true}).catch(()=>{});
    }
  }
  return {
    get active(){return active;},
    get prefs(){return prefs;},
    list(){return entries.map(({key,title,mode,bindings,rules})=>({key,title,mode,bindings,rules}));},
    read,
    async load(){
      let data;
      try{data=await boundedRead(stateFile,maxIndex);}
      catch(error){if(error.code==='ENOENT')return null;damaged=true;throw error;}
      try{({entries,active,prefs,legacy}=decodeIndex(data));damaged=false;}
      catch(error){damaged=true;throw error;}
      return active?{data:await read(active),prefs}:null;
    },
    async save(asset,settings,key=active){
      const model=asset.id;
      if(!digest(model))throw new Error('模型索引无效。');
      const json=serializeManifest(asset.work),manifest=fingerprint(json);
      const importing=key===null;
      const old=importing?entries.find(e=>e.model===model&&e.manifest===manifest):find(key);
      if(importing){
        if(fingerprint(asset.bytes)!==model)throw new Error('作品数据发生变化。');
      }else if(old.model!==model)throw new Error('作品数据发生变化。');
      const item=checkedEntry({key:old?.key??randomUUID(),model,manifest,title:asset.work.title,...describe(asset.work)});
      const next=old?entries.map(e=>e===old?item:e):[...entries,item];
      if(importing){
        await mkdir(join(folder,'models'),{recursive:true});
        await atomicWrite(modelFile(model),asset.bytes);
      }
      if(importing||legacy)await mkdir(join(folder,'manifests'),{recursive:true});
      if(importing||old.manifest!==manifest)await atomicWrite(manifestFile(manifest),json);
      await commit(next,item.key,settings);
    },
    async remove(key){
      find(key);
      await commit(entries.filter(e=>e.key!==key),active===key?null:active,prefs);
    }
  };
}
