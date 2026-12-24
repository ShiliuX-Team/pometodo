export interface RowRect {top:number;height:number;}

/** Closest measured center, independent of how tall the first two rows are. */
export function rowTargetAtOffset(rows:readonly RowRect[],from:number,offset:number):number {
  const active=rows[from];if(!active)return from;
  const center=active.top+active.height/2+offset;
  let target=from,distance=Infinity;
  rows.forEach((row,index)=>{const next=Math.abs(row.top+row.height/2-center);if(next<distance){distance=next;target=index;}});
  return target;
}

export function rowDisplacement(rows:readonly RowRect[],from:number):number {
  const active=rows[from];if(!active)return 0;
  const gap=rows[from+1]?rows[from+1].top-active.top-active.height:from>0?active.top-rows[from-1].top-rows[from-1].height:0;
  return active.height+Math.max(0,gap);
}
