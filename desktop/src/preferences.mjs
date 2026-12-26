export const defaults=Object.freeze({size:96,fps:60,pointer:'system',screen:'auto',paused:false});
export function checkPreferences(patch,original=defaults){
  const p={...original,...patch};
  if(!patch||typeof patch!=='object'||Array.isArray(patch)||Object.keys(p).some(k=>!Object.hasOwn(defaults,k))||
    !Number.isInteger(p.size)||p.size<72||p.size>260||![30,60].includes(p.fps)||
    !['system','amber','crosshair','work'].includes(p.pointer)||typeof p.paused!=='boolean'||
    typeof p.screen!=='string'||!(/^(auto|-?\d{1,16})$/.test(p.screen)))
    throw new Error('请检查桌面显示选项。');
  return p;
}
export function cursorStyle(prefs,work){
  const requested=prefs.pointer==='work'?work.cursor:prefs.pointer;
  return ['amber','crosshair'].includes(requested)?requested:'system';
}
