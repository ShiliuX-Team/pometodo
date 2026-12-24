import {expect,it} from 'vitest';
import {presentMeasuredToolbar,ToolbarSizeCoordinator} from './selectionPresentation';

it('keeps the toolbar hidden until native sizing and both paint frames complete',async()=>{
 const events:string[]=[];let finish!:()=>void;
 const pending=presentMeasuredToolbar('330/66',{
  prepare:()=>new Promise<void>(resolve=>{finish=resolve;}),
  paint:async()=>{events.push('paint');},measure:()=> '330/66',current:()=>true,
  present:async()=>{events.push('show');},
 });
 expect(events).toEqual([]);finish();expect(await pending).toBe('shown');
 expect(events).toEqual(['paint','paint','show']);
});
it('reserves expansion before animation and trims contraction afterward',async()=>{
 const log:string[]=[];const coordinator=new ToolbarSizeCoordinator({width:300,height:66,bar:276},{resize:async(w,h)=>{log.push(`native:${w}/${h}`);},animate:async w=>{log.push(`bar:${w}`);},error:()=>{throw new Error('unexpected');}});
 coordinator.update({width:314,height:66,bar:290});await new Promise(r=>setTimeout(r,0));
 coordinator.update({width:240,height:66,bar:216});await new Promise(r=>setTimeout(r,0));
 expect(log).toEqual(['native:314/66','bar:290','bar:216','native:240/66']);coordinator.dispose();
});
it('serializes rapid updates and never trims an obsolete target',async()=>{
 const log:string[]=[];let finish!:()=>void;
 const coordinator=new ToolbarSizeCoordinator({width:300,height:66,bar:276},{resize:async w=>{log.push(`native:${w}`);},animate:w=>{log.push(`bar:${w}`);return new Promise<void>(r=>{finish=r;});},error:()=>{}});
 coordinator.update({width:240,height:66,bar:216});coordinator.update({width:360,height:66,bar:336});finish();await Promise.resolve();await Promise.resolve();
 expect(log).toEqual(['bar:216','native:360','bar:336']);finish();await Promise.resolve();expect(log).not.toContain('native:240');coordinator.dispose();
});
it('does not show an intermediate responsive layout or a cancelled selection',async()=>{
 for(const [current,size,expected] of [[true,'310/64','changed'],[false,'330/66','cancelled']] as const){
  let shows=0;
  expect(await presentMeasuredToolbar('330/66',{prepare:async()=>{},paint:async()=>{},measure:()=>size,current:()=>current,present:async()=>{shows++;}})).toBe(expected);
  expect(shows).toBe(0);
 }
});
