// Windows reports physical pixels, AppKit reports points. Convert only the
// offset inside the chosen monitor, never divide a negative desktop origin.
export function displayAdapter(layout){
  let cursor;
  const screens=layout.map(({id,x,y,width,height,scale})=>({
    id:String(id),scale,rect:{x,y,width,height},
    bounds:{x,y,width:width/scale,height:height/scale}
  }));
  function nearest({x,y}){
    let best=Infinity,display;
    for(const d of screens){
      const r=d.rect;
      const dx=Math.max(r.x-x,0,x-r.x-r.width+1);
      const dy=Math.max(r.y-y,0,y-r.y-r.height+1);
      const score=dx*dx+dy*dy;
      if(score<best){best=score;display=d;}
    }
    return display;
  }
  return {
    getAllDisplays:()=>screens,
    getCursorScreenPoint:()=>cursor,
    setCursor:point=>{cursor=point;},
    locate(point){
      const {id,scale,bounds:{x,y,width,height}}=nearest(point);
      return {display:{id,width,height},point:{x:(point.x-x)/scale,y:(point.y-y)/scale}};
    },
    physicalBox(id,box){
      const {bounds,scale}=screens.find(d=>d.id===id);
      return [bounds.x+scale*(box.x-bounds.x),bounds.y+scale*(box.y-bounds.y),
        box.width*scale,box.height*scale].map(Math.round);
    }
  };
}
