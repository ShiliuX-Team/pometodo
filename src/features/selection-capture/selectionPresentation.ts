/** Match ContextMenu: prepare while hidden, let the final viewport paint, then show. */
export async function presentMeasuredToolbar(size:string,steps:{prepare():Promise<void>;paint():Promise<void>;measure():string;current():boolean;present():Promise<void>}):Promise<'shown'|'changed'|'cancelled'>{
 await steps.prepare();
 if(!steps.current())return 'cancelled';
 await steps.paint();await steps.paint();
 if(!steps.current())return 'cancelled';
 if(steps.measure()!==size)return 'changed';
 await steps.present();return 'shown';
}
export interface ToolbarSize {width:number;height:number;bar:number}
/** Reserve native space first; animate only the DOM; trim after the final frame.
 * A single serial queue prevents a late shrink from cropping a newer expansion. */
export class ToolbarSizeCoordinator {
 private pending:ToolbarSize|null=null;
 private running=false;
 private disposed=false;
 private size:ToolbarSize;
 constructor(initial:ToolbarSize,private steps:{resize(width:number,height:number):Promise<void>;animate(width:number):Promise<void>;error(error:unknown):void}){this.size=initial;}
 update(target:ToolbarSize){this.pending=target;if(!this.running)void this.run();}
 dispose(){this.disposed=true;this.pending=null;}
 private async run(){this.running=true;try{while(this.pending&&!this.disposed){
  const target=this.pending;this.pending=null;
  const reserve={width:Math.max(this.size.width,target.width),height:Math.max(this.size.height,target.height)};
  if(reserve.width!==this.size.width||reserve.height!==this.size.height){await this.steps.resize(reserve.width,reserve.height);this.size={...this.size,...reserve};}
  if(this.disposed)return;
  // Skip obsolete targets before revealing more content.
  if(this.pending)continue;
  await this.steps.animate(target.bar);if(this.disposed)return;
  this.size.bar=target.bar;
  if(this.pending)continue;
  if(target.width!==this.size.width||target.height!==this.size.height){await this.steps.resize(target.width,target.height);this.size={...target};}
 }}catch(error){if(!this.disposed)this.steps.error(error);}finally{this.running=false;if(this.pending&&!this.disposed)void this.run();}}
}
