import {signals,buttons,metrics,ops,defaults,settings,recognitionDefaults,titles} from './events.mjs';
import {shapes} from './region.mjs';
import {clipLabel,withCompanionActions} from './author.mjs';
import {createChime} from './sound.mjs';
import {orbitConfig,orbitFields} from './orbit.mjs';

const el=id=>document.getElementById(id);
function node(tag,text,style){
  const n=document.createElement(tag);
  if(text!==undefined)n.textContent=text;
  if(style)n.className=style;
  return n;
}
function box(style,...children){
  const n=node('div',undefined,style);
  n.append(...children);
  return n;
}
function button(text,action,style){
  const n=node('button',text,style);
  n.type='button';n.onclick=action;
  return n;
}
const hint=text=>node('p',text,'hint');
const heading=text=>node('h3',text);
const grid=(...items)=>box('formGrid',...items);
const directions={either:'顺逆均可',cw:'顺时针',ccw:'逆时针'};
const units={radius:'模型半径的倍数',dip:'逻辑像素 DIP'};
const kinds={event:'事件',region:'指针在模型区域内',metric:'数值比较',pressed:'按住鼠标键',state:'作品状态',
  all:'全部满足',any:'任一满足',not:'取反',hold:'持续一段时间',count:'规定时间内累计',sequence:'依次发生',orbit:'绕模型旋转',script:'脚本条件'};
const kindOf=c=>Object.keys(kinds).find(k=>Object.hasOwn(c,k));
const sampleScript='const horizontal = abs(dx) > abs(dy);\nreturn event("motion") && horizontal && speed >= 900;';
const near=()=>({metric:'distance',op:'<=',value:50});
const left=()=>({event:'leftDown'});
const condition=kind=>({
  event:left(),region:{region:{shape:'ellipse',x:.5,y:.5,width:.8,height:1}},metric:near(),pressed:{pressed:'left'},state:{state:defaults.initialState},
  all:{all:[near(),left()]},any:{any:[left(),{event:'rightDown'}]},not:{not:{pressed:'left'}},
  hold:{hold:{ms:2000,when:near()}},count:{count:{times:3,withinMs:1500,when:{event:'middleDown'}}},
  sequence:{sequence:{withinMs:900,steps:[left(),{event:'rightDown'}]}},
  orbit:{orbit:orbitConfig()},script:{script:sampleScript}
})[kind];
const templates={
  near:{name:'靠近轻拍',make:()=>condition('all'),event:'leftDown'},
  region:{name:'点击模型区域',make:()=>({all:[{event:'leftClick'},condition('region')]}),event:'leftClick'},
  stay:{name:'靠近并停留',make:()=>condition('hold'),event:'leftClick'},
  sprint:{name:'快速移动',make:()=>({metric:'speed',op:'>=',value:1200}),event:'move',play:'loop'},
  orbit:{name:'绕行两圈',make:()=>condition('orbit'),event:'fastOrbit'},
  count:{name:'三次中键',make:()=>condition('count'),event:'leftLongPress',setState:'兴奋'},
  sequence:{name:'先左后右',make:()=>condition('sequence'),event:'rightDown'},
  rest:{name:'追赶十秒',make:()=>({metric:'chasingMs',op:'>=',value:10000}),event:'inactive'},
  state:{name:'恢复平静',make:()=>({all:[{state:'兴奋'},{metric:'stateMs',op:'>=',value:3000}]}),event:'leftClick'},
  script:{name:'横向甩动',make:()=>condition('script'),event:'leftDown'},
  simple:{name:'自定义事件',make:left,event:'leftClick'}
};
function describe(c){
  const kind=kindOf(c);
  switch(kind){
    case 'event':return signals[c.event];
    case 'region':{
      const r=c.region;
      return '指针在'+shapes[r.shape]+'内（中心 '+r.x+', '+r.y+'，宽 '+r.width+'，高 '+r.height+'）';
    }
    case 'pressed':return '按住'+buttons[c.pressed];
    case 'metric':{
      const [what,unit]=metrics[c.metric].split(' · ');
      return what+' '+c.op+' '+c.value+(unit?' '+unit:'');
    }
    case 'state':return '状态为「'+c.state+'」';
    case 'all':case 'any':return c[kind].map(part=>{
      const text=describe(part);
      return (part.all||part.any)&&!part[kind]?'（'+text+'）':text;
    }).join(kind==='all'?' 且 ':' 或 ');
    case 'not':return '不满足「'+describe(c.not)+'」';
    case 'hold':return describe(c.hold.when)+'，持续 '+c.hold.ms/1000+' 秒';
    case 'count':return c.count.withinMs/1000+' 秒内「'+describe(c.count.when)+'」'+c.count.times+' 次';
    case 'sequence':return c.sequence.withinMs/1000+' 秒内 '+c.sequence.steps.map(describe).join(' → ');
    case 'orbit':{
      const o=orbitConfig(c.orbit);
      return o.withinMs/1000+' 秒内绕行 '+o.degrees+'° · '+directions[o.direction];
    }
    case 'script':return '脚本 · '+c.script.replace(/\s+/g,' ').slice(0,64);
  }
}
function select(id,items,value,change){
  const input=node('select');
  input.id=id;
  for(const [key,title] of (Array.isArray(items)?items.map(s=>[s,s]):Object.entries(items)))
    input.add(new Option(title,key));
  input.value=value;
  input.onchange=()=>change(input.value);
  return input;
}
function label(title,input){
  const label=node('label',title,'field');
  label.append(input);
  return label;
}
function choice(id,title,obj,key,items,fallback){
  return label(title,select(id,items,obj[key]??fallback,value=>{
    if(value==='')delete obj[key];else obj[key]=value;
  }));
}
function field(id,title,obj,key,{min,max,step=1,value='',optional=false}={}){
  const input=node('input');
  input.type=min===undefined?'text':'number';
  input.id=id;input.value=obj[key]??value;input.required=!optional;
  if(input.type==='number'){
    input.min=min;input.max=max;input.step=step;
  }else input.maxLength=64;
  input.oninput=()=>{
    if(optional&&!input.value.trim())delete obj[key];
    else obj[key]=input.type==='number'?input.valueAsNumber:input.value;
  };
  return label(title,input);
}
function regionForm(r,key,picture){
  const canvas=node('canvas');
  canvas.id=key+'-area';canvas.width=canvas.height=320;
  canvas.setAttribute('aria-label','区域预览，可拖动框选或用右侧数值调整');
  const controls=box('regionSettings',choice(key+'-shape','区域形状',r,'shape',shapes));
  const fields={};
  for(const [name,title] of Object.entries({x:'中心 X',y:'中心 Y',width:'宽度',height:'高度'})){
    const extent=name==='width'||name==='height';
    const input=field(key+'-'+name,title,r,name,{min:extent?.001:0,max:extent?2:1,step:'any'});
    fields[name]=input.querySelector('input');
    controls.append(input);
  }
  function paint(){
    const ctx=canvas.getContext('2d'),s=canvas.width;
    ctx.clearRect(0,0,s,s);
    if(picture)ctx.drawImage(picture,0,0,s,s);
    if(Object.values(fields).some(i=>!i.validity.valid))return;
    ctx.beginPath();
    if(r.shape==='ellipse')ctx.ellipse(s*r.x,s*r.y,s*r.width/2,s*r.height/2,0,0,Math.PI*2);
    else ctx.rect(s*(r.x-r.width/2),s*(r.y-r.height/2),s*r.width,s*r.height);
    ctx.fillStyle='#07796736';ctx.fill();
    ctx.strokeStyle='#fff';ctx.lineWidth=6;ctx.stroke();
    ctx.strokeStyle='#066851';ctx.lineWidth=3;ctx.stroke();
  }
  const at=e=>{
    const b=canvas.getBoundingClientRect();
    const ratio=n=>Math.min(1,Math.max(0,n));
    return {x:ratio((e.clientX-b.left)/b.width),y:ratio((e.clientY-b.top)/b.height)};
  };
  let start;
  function update(e){
    if(e.pointerId!==start?.id)return;
    const {x,y}=at(e),width=Math.abs(x-start.x),height=Math.abs(y-start.y);
    const next=Math.max(width,height)<.015?{x,y}:
      {x:(x+start.x)/2,y:(y+start.y)/2,width:Math.max(.001,width),height:Math.max(.001,height)};
    for(const [key,value] of Object.entries(next)){
      r[key]=Math.round(value*1000)/1000;
      fields[key].value=r[key];
    }
    paint();
  }
  canvas.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return;
    start={id:e.pointerId,...at(e)};
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=update;
  canvas.onpointerup=e=>{update(e);if(start?.id===e.pointerId)start=null;};
  canvas.onlostpointercapture=canvas.onpointercancel=e=>{if(start?.id===e.pointerId)start=null;};
  controls.oninput=controls.onchange=paint;
  paint();
  return box('',box('regionForm',canvas,controls),hint('在待机图上单击移动中心，拖动重画范围。左上为 (0, 0)，右下为 (1, 1)。区域跟随模型中心和大小，绑定模式下停用。'));
}
function orbitForm(o,key){
  const parts=Object.entries(orbitFields).map(([name,[title,min,max,unit]])=>
    field(key+'-'+name,title+(unit?' · '+unit:''),o,name,
      {min,max,step:name.endsWith('Ms')?1:'any',value:orbitConfig(o)[name]}));
  return box('orbitFields',
    grid(parts[0],parts[1],choice(key+'-direction','方向',o,'direction',directions,'either')),
    grid(choice(key+'-unit','距离单位',o,'unit',units,'radius'),parts[2],parts[3]),
    hint('一圈为 360°。半径按模型静止时的大小计算。绑定模式下暂停识别环绕。'),
    grid(...parts.slice(4)),hint('方向一致性为 0.5 到 1。值越高，允许的反向折返越少。'));
}
function describeOutcome(rule){
  return [rule.clip?(rule.play==='loop'?'循环 ':'播放 ')+rule.clip:'',
    rule.facing==='pointer'?'朝向指针':rule.facing==='heading'?'保持当前朝向':rule.facing==='mirror'?'按方向镜像':'',
    rule.holdPosition?'原地播放':'',rule.stride?'随步速调整':'',rule.setState?'切到「'+rule.setState+'」':''].filter(Boolean).join(' · ');
}
export function setupStudio({get,commit,solo}){
  const dialog=el('editDialog'),body=el('editBody'),extra=el('extraActions');
  const error=el('editError');
  let saved,rows=new Map();
  function switchTab(tab){
    for(const name of ['preset','rule']){
      el(name+'Tab').setAttribute('aria-pressed',String(tab===name));
      el(name+'Panel').hidden=tab!==name;
    }
  }
  function show(labelText,apply){
    el('editTitle').textContent=labelText;
    error.hidden=true;
    extra.replaceChildren();
    body.replaceChildren();
    saved=apply;
    dialog.showModal();
    body.scrollTop=0;
  }
  function transact(candidate){
    try{
      commit(candidate);
      if(dialog.open)dialog.close();
      render();
    }catch(e){
      error.hidden=false;error.textContent=(e.path?e.path+'　':'')+e.message;
      if(!dialog.open){el('message').textContent=error.textContent;render();}
    }
  }
  function companionEditor(){
    const {work,names}=get(),selected={restMs:4000};
    const clips=Object.fromEntries([['','保留现状'],...names.map(name=>[name,clipLabel(work,name)])]);
    show('快速配置跟随互动',()=>{
      try{transact(withCompanionActions(work,selected));}
      catch(e){error.hidden=false;error.textContent=e.message;}
    });
    body.append(heading('选择这个模型的动作'),
      hint('只添加你选中的动作。选择中键动作会更新原有的中键绑定。生成的规则和动画设置都能继续编辑。'),
      grid(choice('pickRun','跟随 · 跑步',selected,'run',clips,''),
        choice('pickWalk','跟随 · 走路（选填）',selected,'walk',clips,'')),
      hint('跑步可单独使用。再选一段走路，角色就能根据速度切换步态。两个片段应从同一只脚落地开始。'),
      grid(choice('pickTouch','左键点角色',selected,'touch',clips,''),
        choice('pickWave','按下中键',selected,'wave',clips,'')),
      hint('轻触时原地回应，移出停距后继续追赶。需要边走边招手时，可在动画设置中选择上身骨骼。'),
      grid(choice('pickRest','空闲时播放',selected,'rest',clips,''),
        field('pickRestMs','空闲多久 · ms',selected,'restMs',{min:100,max:3600000})),
      hint('空闲动作会在鼠标重新操作时结束。已有动画打断设置会保留。'));
  }
  function clipEditor(){
    const {work,names,bones}=get();
    const options=structuredClone(work.clipOptions??{});
    let clip=names[0];
    const synth=createChime({unavailable:()=>{
      error.hidden=false;error.textContent='无法试听，请检查设备的音频设置。';
    }});
    show('动画设置',()=>{
      const candidate=structuredClone(work);
      const entries=Object.entries(options).filter(([,config])=>Object.keys(config).length);
      if(entries.length)candidate.clipOptions=Object.fromEntries(entries);
      else delete candidate.clipOptions;
      transact(candidate);
    });
    dialog.addEventListener('close',()=>synth.release(),{once:true});
    const form=box('');
    const picker=select('optionClip',Object.fromEntries(names.map(name=>[name,clipLabel(work,name)])),
      clip,value=>{clip=value;draw();});
    function draw(){
      error.hidden=true;synth.stop();form.replaceChildren();
      if(!Object.hasOwn(options,clip))Object.defineProperty(options,clip,{value:{},enumerable:true,configurable:true});
      const config=options[clip];
      const roots=bones[clip]??[];
      form.append(grid(field('optionHint','玩法卡片上的提示 · 可选',config,'hint',{optional:true})),
        heading('单次动作'),
        grid(choice('interrupt','提前结束的条件',config,'interrupt',
          {'':'按优先级播放','input':'有新的鼠标操作','move':'鼠标移动','chase':'指针超出停距（跟随）'},'')),
        hint('动作的优先级仍然有效。循环动画由触发条件控制。'));
      if(roots.length){
        const layer=box('boneList');
        for(const spec of roots){
          const check=node('input');check.type='checkbox';check.value=spec;
          check.checked=config.bones?.includes(spec)??false;
          check.onchange=()=>{
            const chosen=[...layer.querySelectorAll('input:checked')].map(input=>input.value);
            if(chosen.length>16){check.checked=false;error.hidden=false;error.textContent='最多选择 16 个骨骼分支。';return;}
            error.hidden=true;
            if(chosen.length)config.bones=chosen;else delete config.bones;
          };
          const item=node('label');item.append(check,node('span',spec));layer.append(item);
        }
        form.append(heading('只控制指定骨骼'),hint('不选时播放全身动作。勾选后包含子骨骼，其他部位会继续待机或走跑。'),layer);
      }else form.append(hint('这个片段没有可单独指定的骨骼分支，将播放全身动作。'));
      const sound=box('');
      const toggle=select('soundWave',{'':'不发声',sine:'柔和 · 正弦波',triangle:'清脆 · 三角波'},
        config.sound?config.sound.wave??'sine':'',value=>{
          synth.stop();
          if(!value)delete config.sound;
          else config.sound={notes:[659,988],noteMs:90,...config.sound,wave:value};
          refresh();
        });
      function refresh(){
        sound.replaceChildren();
        const s=config.sound;
        if(!s)return;
        const notes=node('input');notes.id='notes';notes.type='text';notes.maxLength=64;
        notes.value=s.notes.join(', ');notes.required=true;
        notes.oninput=()=>{
          s.notes=notes.value.trim().split(/[,，\s]+/).map(Number);
          notes.setCustomValidity(s.notes.length>8||s.notes.some(n=>!Number.isInteger(n)||n<55||n>2400)?
            '请用逗号分隔 1 至 8 个频率，每个为 55 至 2400 的整数。':'');
        };
        const preview=button('试听',()=>{
          if(el('editForm').reportValidity())synth.play(s,50);
        });
        sound.append(grid(label('音高 · Hz，逗号分隔',notes)),
          grid(field('noteMs','单音时长 · ms',s,'noteMs',{min:25,max:220}),
            field('delayMs','延迟 · ms',s,'delayMs',{min:0,max:2000,value:0}),
            field('soundGain','相对音量 · 0 到 1',s,'gain',{min:0,max:1,step:'any',value:.4})),
          hint('最多 8 个音，频率 55 到 2400 Hz。试听使用 50% 音量，桌面音量由使用者决定。'),preview);
      }
      form.append(heading('动作开始时的音效'),grid(label('音色',toggle)),sound);
      refresh();
    }
    extra.append(button('重置此动画',()=>{delete options[clip];draw();}));
    body.append(grid(label('动画片段',picker)),form);
    draw();
  }
  function settingsEditor(orbitFirst=false){
    const candidate=structuredClone(get().work);
    const r=candidate.recognition=structuredClone(candidate.recognition??{});
    show('识别设置与初始状态',()=>transact(candidate));
    const general=box('',
      heading('基础判定'),grid(...Object.entries(settings).map(([k,[title,value,min,max,unit]])=>
        field('setting-'+k,title+' · '+unit,r,k,{value,min,max}))),
      grid(field('initialState','作品初始状态',candidate,'initialState',{value:defaults.initialState})),
      hint('设置随当前作品保存。按键和手势的时间单位为毫秒，1000 毫秒等于 1 秒。'));
    const o=box('',heading('快速环绕'),orbitForm(r.orbit??={},'orbit'),
      grid(field('orbit-cooldown','触发冷却 · ms',r,'orbitCooldownMs',{min:0,max:3600000,value:0})));
    body.append(...(orbitFirst?[o,general]:[general,o]));
    extra.append(button('恢复默认',()=>{
      delete candidate.recognition;
      delete candidate.initialState;
      transact(candidate);
    }));
    body.querySelector('input')?.focus({preventScroll:true});
  }
  function edit(index=-1,copy=false){
    const {work,names}=get();
    const rules=work.rules??[];
    let template='near',rule;
    const exists=name=>rules.some(r=>r.id===name);
    const unique=name=>{
      let id=name;
      for(let i=2;exists(id);i++)id=name.slice(0,57)+' '+i;
      return id;
    };
    function useTemplate(key){
      template=key;
      const item=templates[key];
      rule={id:unique(item.name),when:item.make(),clip:work.events[item.event]??work.events.idle,
        priority:defaults.priority,cooldownMs:0,play:item.play??'once'};
      if(item.setState)rule.setState=item.setState;
      if(key==='state')rule.setState=work.initialState??defaults.initialState;
      if(key==='state'&&rule.setState==='兴奋')rule.setState='平静';
    }
    if(index>=0){
      rule=structuredClone(rules[index]);
      if(copy){rule.id=unique(rule.id);index=-1;template='copy';}
    }else useTemplate(template);
    function apply(){
      const next=structuredClone(work);
      rule.id=rule.id.trim();
      if(!rule.clip&&!rule.setState?.trim()){
        error.hidden=false;error.textContent='请选择一段动画，或填写要切换到的状态。';
        el('ruleState').focus();return;
      }
      if(rule.setState)rule.setState=rule.setState.trim();
      if(!rule.clip)delete rule.facing;
      if(!rule.clip||rule.play==='loop')delete rule.holdPosition;
      if(!rule.clip||rule.play!=='loop')delete rule.stride;
      (next.rules??=[])[index<0?rules.length:index]=rule;
      transact(next);
    }
    show(index<0?'新建规则':'编辑规则',apply);
    function redraw(){
      error.hidden=true;
      const scroll=body.scrollTop;
      body.replaceChildren();
      if(index<0){
        const items=Object.fromEntries(Object.entries(templates).map(([id,item])=>[id,item.name]));
        if(copy)items.copy='从原规则复制';
        body.append(label('从模板开始',select('ruleTemplate',items,template,key=>{
          if(key==='copy'){rule=structuredClone(sourceCopy);template=key;}
          else useTemplate(key);
          redraw();
        })));
      }
      body.append(grid(field('ruleId','规则名称',rule,'id'),
        field('rulePriority','优先级 · 0 至 100',rule,'priority',{min:0,max:100,value:defaults.priority}),
        field('ruleCooldown','冷却 · ms',rule,'cooldownMs',{min:0,max:3600000,value:0})));
      body.append(heading('触发条件'));
      function conditionForm(c,set,path,remove=null,order=0,moveUp=null){
        const kind=kindOf(c);
        const row=box('conditionHead');
        if(order)row.append(node('span',String(order).padStart(2,'0')));
        const k=select(path+'-type',kinds,kind,v=>{set(condition(v));redraw();});
        k.setAttribute('aria-label','条件类型');
        row.append(k);
        if(moveUp)row.append(button('上移',()=>{moveUp();redraw();}));
        if(remove)row.append(button('移除',()=>{remove();redraw();},'danger'));
        const panel=box('condition',row);
        const inside=(list,i,min)=>{
          const shift=i>0?()=>{[list[i-1],list[i]]=[list[i],list[i-1]];}:null;
          return conditionForm(list[i],v=>list[i]=v,path+'-'+i,
            list.length>min?()=>list.splice(i,1):null,i+1,shift);
        };
        switch(kind){
          case 'region':panel.append(regionForm(c.region,path,get().reference));break;
          case 'event':panel.append(grid(choice(path+'-event','事件',c,'event',signals)));break;
          case 'metric':panel.append(grid(choice(path+'-metric','指标',c,'metric',metrics),
            choice(path+'-op','比较',c,'op',ops),field(path+'-value','阈值',c,'value',{min:-1e12,max:1e12,step:'any'})));break;
          case 'state':panel.append(grid(field(path+'-state','当前状态',c,'state')));break;
          case 'pressed':panel.append(grid(choice(path+'-pressed','保持按下',c,'pressed',buttons)));break;
          case 'not':panel.append(conditionForm(c.not,v=>c.not=v,path+'-sub'));break;
          case 'all':case 'any':case 'sequence':{
            const seq=kind==='sequence';
            const list=seq?c.sequence.steps:c[kind];
            if(seq)panel.append(grid(field(path+'-within','从第一步到最后一步 · ms',c.sequence,'withinMs',{min:1,max:3600000})));
            list.forEach((_,i)=>panel.append(inside(list,i,seq?2:1)));
            if(list.length<16)panel.append(button(seq?'＋ 添加步骤':'＋ 添加条件',()=>{list.push(left());redraw();}));
            break;
          }
          case 'count':case 'hold':{
            const item=c[kind];
            if(kind==='count')panel.append(grid(field(path+'-times','累计次数',item,'times',{min:2,max:100}),
              field(path+'-within','统计窗口 · ms',item,'withinMs',{min:1,max:3600000})));
            else panel.append(grid(field(path+'-ms','持续时间 · ms',item,'ms',{min:1,max:3600000})));
            panel.append(conditionForm(item.when,v=>item.when=v,path+'-sub'));
            break;
          }
          case 'orbit':panel.append(orbitForm(c.orbit,path));break;
          case 'script':{
            const text=node('textarea');
            text.id=path+'-script';text.spellcheck=false;text.maxLength=1024;text.required=true;
            text.value=c.script;text.oninput=()=>c.script=text.value;
            const help=node('details');
            help.append(node('summary','可用的变量和函数'),node('p',Object.entries(metrics).map(([k,v])=>k+' · '+v).join('，')),
              node('p','event("leftDown")、pressed("left")、inState("平静")、abs、min、max、sqrt、hypot、clamp。'),
              node('p','事件名　'+Object.keys(signals).join('、')));
            panel.append(hint('写一个布尔表达式，或用 const 定义局部变量后 return 真或假。没有网络、文件或系统接口。'),
              label('判断脚本',text),help);
            break;
          }
        }
        return panel;
      }
      const clips=Object.fromEntries([['','仅切换状态'],...names.map(name=>[name,clipLabel(work,name)])]);
      const facing=choice('ruleFacing','播放朝向',rule,'facing',
        {'':'模型原朝向',pointer:'转向指针',heading:'保持当前朝向',mirror:'指针在左侧时镜像'},'');
      const travel=label('跟随时的位置',select('ruleTravel',{'':'继续追赶',hold:'原地播完单次动作'},
        rule.holdPosition?'hold':'',value=>{
          if(value)rule.holdPosition=true;
          else delete rule.holdPosition;
        }));
      const clipChoice=choice('ruleClip','播放动画',rule,'clip',clips,'');
      const playChoice=choice('rulePlay','播放方式',rule,'play',{once:'单次',loop:'条件成立时循环'},'once');
      const stride=box('');
      const cadence=label('跟随时的步频',select('ruleCadence',{'':'固定原速',stride:'随角色速度调整'},
        rule.stride?'stride':'',value=>{
          if(value)rule.stride={length:1.75,minRate:.75,maxRate:1.35};
          else delete rule.stride;
          refreshTravel();
        }));
      function refreshTravel(){
        facing.hidden=!rule.clip;
        travel.hidden=!rule.clip||rule.play==='loop';
        cadence.hidden=!rule.clip||rule.play!=='loop';
        stride.replaceChildren();
        if(!cadence.hidden&&rule.stride)stride.append(grid(
          field('strideLength','每周期移动几个身长',rule.stride,'length',{min:.05,max:20,step:'any'}),
          field('strideMin','最低倍率',rule.stride,'minRate',{min:.1,max:1,step:'any'}),
          field('strideMax','最高倍率',rule.stride,'maxRate',{min:1,max:4,step:'any'})),
          hint('身长按显示尺寸计算。只在跟随模式调整循环速度，单次动作保持原速。'));
        if(!cadence.hidden&&rule.stride){
          const choices=Object.fromEntries([['','只用主片段'],...names.filter(n=>n!==rule.clip).map(n=>[n,clipLabel(work,n)])]);
          if(rule.stride.walk?.clip===rule.clip)delete rule.stride.walk;
          const walking=select('walkClip',choices,rule.stride.walk?.clip??'',value=>{
            if(value)rule.stride.walk={length:.92,runAt:1.85,walkAt:1.35,...rule.stride.walk,clip:value};
            else delete rule.stride.walk;
            refreshTravel();
          });
          stride.append(grid(label('慢速走路片段 · 可选',walking)));
          const walk=rule.stride.walk;
          if(walk)stride.append(grid(
            field('walkLength','走路每周期的身长',walk,'length',{min:.05,max:20,step:'any'}),
            field('walkAt','退回走路 · 身长/秒',walk,'walkAt',{min:.05,max:20,step:'any'}),
            field('runAt','开始跑步 · 身长/秒',walk,'runAt',{min:.05,max:20,step:'any'})),
            hint('走路阈值要低于跑步阈值。走路按实际距离推进，可以慢到停住。两个片段的落脚点应对齐。'));
        }
      }
      clipChoice.addEventListener('change',refreshTravel);
      playChoice.addEventListener('change',refreshTravel);
      refreshTravel();
      body.append(conditionForm(rule.when,c=>rule.when=c,'when'),heading('满足条件后'),
        grid(clipChoice,playChoice,
          field('ruleState','切换到状态 · 可选',rule,'setState',{optional:true})),
        grid(facing,travel,cadence),stride,
        hint('数值越大越优先。预设按键为 40，滚轮为 30。空白状态表示不切换。'));
      body.scrollTop=scroll;
    }
    const sourceCopy=copy?structuredClone(rule):null;
    if(index>=0){
      const remove=button('删除规则',()=>{
        if(remove.dataset.sure!=='true'){
          remove.dataset.sure='true';remove.textContent='确定删除';return;
        }
        const next=structuredClone(work);next.rules.splice(index,1);transact(next);
      },'danger');
      extra.append(remove,button('复制新建',()=>{dialog.close();edit(index,true);}));
    }
    redraw();
    el('ruleId').focus({preventScroll:true});
  }
  function render(){
    const {work}=get(),rules=work.rules??[];
    const list=el('rulesList');
    list.replaceChildren();rows=new Map();
    el('rulesCount').textContent=rules.length;
    if(!rules.length)list.append(node('div','先给预设事件选动画，或新建规则。可以从靠近停留、速度、计数、顺序和脚本等模板开始。','emptyRules'));
    for(const [index,rule] of rules.entries()){
      const enabled=rule.enabled!==false;
      const card=box('ruleCard'+(enabled?'':' off'));
      card.dataset.rule=rule.id;rows.set(rule.id,card);
      const checkbox=node('input');checkbox.type='checkbox';checkbox.checked=enabled;
      checkbox.setAttribute('aria-label','启用'+rule.id);
      checkbox.onchange=()=>{
        const candidate=structuredClone(work);
        candidate.rules[index].enabled=checkbox.checked;
        transact(candidate);
      };
      const name=node('strong',rule.id);
      const rank=node('span','优先级 '+(rule.priority??defaults.priority),'rank');
      rank.title=rule.cooldownMs?'冷却 '+rule.cooldownMs+' ms':'无冷却';
      name.prepend(checkbox);name.append(rank);
      const tools=box('tools');
      if(index>0){
        const up=button('↑',()=>{
          const candidate=structuredClone(work),r=candidate.rules;
          [r[index-1],r[index]]=[r[index],r[index-1]];
          transact(candidate);
        });
        up.setAttribute('aria-label','上移'+rule.id);tools.append(up);
      }
      if(rule.clip){
        const play=button('▶',()=>solo(rule.id));
        play.setAttribute('aria-label','试播规则'+rule.id);tools.append(play);
      }
      const editBtn=button('编辑',()=>edit(index),'mainEdit');
      editBtn.setAttribute('aria-label','编辑'+rule.id);tools.append(editBtn);
      const outcome=node('p','→ '+describeOutcome(rule),'outcome');
      const progress=node('span','','ruleProgress');
      outcome.append(progress);
      card.append(box('row',name,tools),node('p',describe(rule.when),'body'),outcome);
      list.append(card);
    }
  }
  function feedback(items){
    for(const item of items){
      const output=rows.get(item.id)?.querySelector('.ruleProgress');
      if(!output)continue;
      const hints=[];
      if(item.waiting)hints.push('等待当前动作结束');
      if(item.cooldownLeftMs>0)hints.push('冷却 '+(Math.ceil(item.cooldownLeftMs/100)/10)+' 秒');
      for(const {kind,value,total} of item.progress){
        if(!value||value===total)continue;
        hints.push(kind==='hold'?(value/1000).toFixed(1)+' / '+total/1000+' 秒':
          (kind==='count'?'累计 ':'步骤 ')+value+' / '+total);
      }
      const text=hints.join(' · ');
      if(output.textContent!==text)output.textContent=text;
    }
  }
  function active(id){for(const [key,row] of rows)row.classList.toggle('active',key===id);}
  el('ruleTab').onclick=()=>switchTab('rule');
  el('presetTab').onclick=()=>switchTab('preset');
  el('clipSettings').onclick=clipEditor;
  el('companion').onclick=companionEditor;
  el('settings').onclick=()=>settingsEditor();
  el('createRule').onclick=()=>edit();
  el('closeEditor').onclick=el('cancelEditor').onclick=()=>dialog.close();
  el('editForm').onsubmit=e=>{e.preventDefault();saved();};
  return {render,active,feedback,switchTab,settingsEditor,edit};
}
