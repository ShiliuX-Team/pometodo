export function subscribeSelection<T>(subscribe:(receive:(value:T)=>void)=>Promise<()=>void>,read:()=>Promise<T>,receive:(value:T)=>void,fail:(error:unknown)=>void){
 let active=true,events=0;let unsubscribe:(()=>void)|undefined;
 const registration=subscribe(value=>{events++;if(active)receive(value);});
 void registration.then(async off=>{
  if(!active){off();return;}
  unsubscribe=off;const beforeRead=events,value=await read();
  if(active&&events===beforeRead)receive(value);
 }).catch(error=>{if(active)fail(error);});
 return()=>{active=false;unsubscribe?.();};
}
