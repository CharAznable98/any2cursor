// The same byte limit applies on entry and on export, including non-ASCII labels.
export const manifestBytes=64*1024;
const error=(code,message)=>{throw Object.assign(new Error(message),{code,path:'/'});};
const tooBig=()=>error('LIMIT','清单最大 64 KiB，请精简规则或脚本。');

export function parseManifest(bytes){
  if(bytes.byteLength>manifestBytes)tooBig();
  let text,value;
  try{
    text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    value=JSON.parse(text);
  }catch{error('SCHEMA','请提供 UTF-8 编码的有效 JSON 清单。');}
  if(!value||typeof value!=='object'||Array.isArray(value))error('SCHEMA','清单应为 JSON 对象。');
  // The grammar is already valid. Scan complete quoted tokens to detect duplicate
  // keys before JSON.parse's last-value-wins resolution can affect the work.
  const scopes=[];
  for(const [token] of text.matchAll(/[{}\[\]]|"(?:[^"\\]|\\.)*"(?:\s*:)?/g)){
    if(token==='{'||token==='['){
      scopes.push(token==='{'?new Set():null);
      if(scopes.length>32)error('LIMIT','JSON 嵌套层数过多。');
    }else if(token==='}'||token===']')scopes.pop();
    else if(token.endsWith(':')){
      const key=JSON.parse(token.slice(0,-1)),keys=scopes.at(-1);
      if(keys.has(key))error('SCHEMA','清单字段重复「'+key.slice(0,64)+'」。');
      keys.add(key);
    }
  }
  return value;
}

export function serializeManifest(work){
  const encoder=new TextEncoder();
  for(const indent of [2,0]){
    const text=JSON.stringify(work,null,indent);
    if(encoder.encode(text).byteLength<=manifestBytes)return text;
  }
  tooBig();
}
