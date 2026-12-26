// Acorn is a parser only. Build typed readers for a small, pure expression language.
// No dynamic evaluation, property access, environment objects or arbitrary function calls.
import {parse} from 'acorn';
import {buttons,metrics,signals,continuous} from './events.mjs';

const math={
  abs:[1,Math.abs],min:[2,Math.min],max:[2,Math.max],hypot:[2,Math.hypot],sqrt:[1,Math.sqrt],
  clamp:[3,(v,min,max)=>Math.max(min,Math.min(max,v))]
};
const arithmetic={
  '+':(a,b)=>a+b, '-':(a,b)=>a-b, '*':(a,b)=>a*b, '/':(a,b)=>a/b, '%':(a,b)=>a%b
};
const compare={
  '>':(a,b)=>a>b, '>=':(a,b)=>a>=b, '<':(a,b)=>a<b, '<=':(a,b)=>a<=b,
  '===':(a,b)=>a===b, '!==':(a,b)=>a!==b, '==':(a,b)=>a===b, '!=':(a,b)=>a!==b
};
const queries=['event','pressed','inState'];
export const limits={chars:1024,nodes:120,depth:16,locals:12};
const finite=value=>Number.isFinite(value)?value:undefined;
const bool=(read,pulseOnly=false)=>({type:'boolean',read,pulseOnly});
const numeric=read=>({type:'number',read,pulseOnly:false});

export function compileScript(source,inspect=()=>{}){
  if(typeof source!=='string'||!source.trim()||[...source].length>limits.chars)
    throw new Error('脚本必须包含 1–1024 个字符。');
  let tree;
  try{tree=parse(source,{ecmaVersion:2022,allowReturnOutsideFunction:true,locations:true});}
  catch(e){throw new Error('脚本语法错误 '+e.message);}
  const fail=(node,text)=>{throw new Error('第 '+node.loc.start.line+' 行，'+text);};
  let size=0;
  const locals=new Map();
  function expression(node,depth=0){
    if(!node)throw new Error('缺少返回值。');
    if(depth>limits.depth||++size>limits.nodes)fail(node,'表达式过于复杂。');
    const nested=(n,expected)=>{
      const result=expression(n,depth+1);
      if(expected&&result.type!==expected)fail(n,expected==='boolean'?'此处需要真假判断。':'此处需要数值。');
      return result;
    };
    if(node.type==='Literal'){
      if(Number.isFinite(node.value))return numeric(()=>node.value);
      if(typeof node.value==='boolean')return bool(()=>node.value);
    }
    if(node.type==='Identifier'){
      const {name}=node;
      if(Object.hasOwn(metrics,name)){
        inspect('metric',name);
        return numeric(frame=>finite(frame.metrics[name]));
      }
      if(locals.has(name))return locals.get(name);
      fail(node,'未知变量 '+name+'。');
    }
    if(node.type==='LogicalExpression' && ['&&','||'].includes(node.operator)){
      const l=nested(node.left,'boolean'),r=nested(node.right,'boolean');
      if(node.operator==='&&')return bool((f,v)=>l.read(f,v)===true&&r.read(f,v)===true,l.pulseOnly||r.pulseOnly);
      return bool((f,v)=>l.read(f,v)===true||r.read(f,v)===true,l.pulseOnly&&r.pulseOnly);
    }
    if(node.type==='UnaryExpression' && ['!','-','+'].includes(node.operator)){
      if(node.operator==='!'){
        const arg=nested(node.argument,'boolean');
        return bool((f,v)=>{const a=arg.read(f,v);return a===undefined?undefined:!a;});
      }
      const arg=nested(node.argument,'number');
      return numeric((f,v)=>{const n=arg.read(f,v);return node.operator==='-'?finite(-n):n;});
    }
    if(node.type==='BinaryExpression'){
      const op=node.operator;
      if(Object.hasOwn(arithmetic,op)){
        const l=nested(node.left,'number'),r=nested(node.right,'number');
        return numeric((f,v)=>finite(arithmetic[op](l.read(f,v),r.read(f,v))));
      }
      if(Object.hasOwn(compare,op)){
        const l=nested(node.left,op.includes('==')||op==='!='?undefined:'number');
        const r=nested(node.right,l.type);
        return bool((f,v)=>{
          const a=l.read(f,v),b=r.read(f,v);
          return a===undefined||b===undefined?undefined:compare[op](a,b);
        });
      }
    }
    if(node.type==='ConditionalExpression'){
      const check=nested(node.test,'boolean'),yes=nested(node.consequent),no=nested(node.alternate,yes.type);
      return {type:yes.type,pulseOnly:yes.pulseOnly&&no.pulseOnly,read:(f,v)=>{
        const value=check.read(f,v);
        return value===undefined?undefined:(value?yes:no).read(f,v);
      }};
    }
    if(node.type==='CallExpression' && node.callee.type==='Identifier'&&!node.optional){
      const name=node.callee.name, args=node.arguments;
      if(queries.includes(name)){
        const value=args[0]?.value;
        if(args.length!==1 || args[0].type!=='Literal' || typeof value!=='string'||!value.trim()||[...value].length>64)
          fail(node,name+' 需要一个字符串常量。');
        if(name==='event'&&!Object.hasOwn(signals,value))fail(node,'无法识别事件 '+value+'。');
        if(name==='pressed'&&!Object.hasOwn(buttons,value))fail(node,'无法识别按键 '+value+'。');
        inspect(name,value);
        if(name==='event')return bool(frame=>frame.events.has(value),!continuous.has(value));
        if(name==='pressed')return bool(frame=>frame.held.has(value));
        return bool(frame=>frame.state===value);
      }
      if(Object.hasOwn(math,name)){
        const [arity,apply]=math[name];
        if(args.length!==arity)fail(node,name+' 需要 '+arity+' 个参数。');
        const readers=args.map(arg=>nested(arg,'number').read);
        return numeric((f,v)=>{
          const values=readers.map(read=>read(f,v));
          return values.every(Number.isFinite)?finite(apply(...values)):undefined;
        });
      }
    }
    fail(node,'只可使用指标、逻辑运算、算术和内置函数。');
  }
  const body=tree.body;
  const bindings=[];
  for(const node of body.slice(0,-1)){
    if(node.type!=='VariableDeclaration'||node.kind!=='const'||node.declarations.length!==1)
      fail(node,'每条前置语句只能定义一个 const。');
    const {id,init}=node.declarations[0];
    if(id.type!=='Identifier'||locals.has(id.name)||Object.hasOwn(metrics,id.name)
      ||Object.hasOwn(math,id.name)||queries.includes(id.name)||locals.size>=limits.locals)
      fail(node,'局部名称重复、不可用或数量超限。');
    const definition=expression(init),slot=bindings.length;
    bindings.push(definition.read);
    locals.set(id.name,{...definition,read:(_,values)=>values[slot]});
  }
  const last=body.at(-1);
  if(!last)throw new Error('需要表达式或 return 语句。');
  if(last.type!=='ReturnStatement' && last.type!=='ExpressionStatement')fail(last,'需要表达式或 return 语句。');
  const result=expression(last.argument??last.expression);
  if(result.type!=='boolean')fail(last,'脚本必须返回布尔值。');
  const run=frame=>{
    const values=[];
    for(const get of bindings)values.push(get(frame,values));
    return result.read(frame,values)===true;
  };
  run.pulseOnly=result.pulseOnly;
  return run;
}
