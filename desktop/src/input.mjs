const types=new Set(['motion','leftDown','leftUp','rightDown','rightUp','middleDown','middleUp','wheel']);
const macEvents={1:'leftDown',2:'leftUp',3:'rightDown',4:'rightUp',5:'motion',6:'motion',7:'motion',
  22:'wheel',25:'middleDown',26:'middleUp',27:'motion'};

function checked(type,x,y,buttons,wheelY,stamp){
  if(!types.has(type)||!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(wheelY)||
    !Number.isFinite(stamp)||!Number.isInteger(buttons)||buttons<0||buttons>7)return null;
  return {type,x,y,buttons,wheelY,stamp};
}
export function decodeLine(line){
  if(['ready','reset','blocked','styled','system'].includes(line))return {type:line};
  const fields=line.split(' ');
  return fields.length===6?checked(macEvents[fields[0]]??fields[0],...fields.slice(1).map(Number)):null;
}
