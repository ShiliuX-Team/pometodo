import {expect,it,vi} from 'vitest';
import {subscribeSelection} from './selectionSubscription';
function deferred<T>(){let resolve!:(value:T)=>void;let reject!:(error:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
const flush=async()=>{for(let n=0;n<6;n++)await Promise.resolve();};
it('registers the listener before reading the initial state',async()=>{
 const registration=deferred<()=>void>(),read=vi.fn(async()=> 'quiet'),receive=vi.fn();
 const stop=subscribeSelection(()=>registration.promise,read,receive,vi.fn());
 expect(read).not.toHaveBeenCalled();registration.resolve(vi.fn());await flush();
 expect(read).toHaveBeenCalledOnce();expect(receive).toHaveBeenCalledWith('quiet');stop();
});
it('does not let a late initial quiet state erase a newer selection event',async()=>{
 let event!:(value:string)=>void;const initial=deferred<string>(),receive=vi.fn();
 const stop=subscribeSelection<string>(callback=>{event=callback;return Promise.resolve(vi.fn());},()=>initial.promise,receive,vi.fn());
 await flush();event('toolbar');initial.resolve('quiet');await flush();
 expect(receive.mock.calls).toEqual([['toolbar']]);stop();
});
it('reports failed registration and releases a listener that finishes after unmount',async()=>{
 const error=new Error('fixture'),fail=vi.fn();subscribeSelection(()=>Promise.reject(error),vi.fn(async()=> 'quiet'),vi.fn(),fail);await flush();expect(fail).toHaveBeenCalledWith(error);
 const registration=deferred<()=>void>(),off=vi.fn(),read=vi.fn(),receive=vi.fn();
 const stop=subscribeSelection(()=>registration.promise,read,receive,vi.fn());stop();registration.resolve(off);await flush();
 expect(off).toHaveBeenCalledOnce();expect(read).not.toHaveBeenCalled();expect(receive).not.toHaveBeenCalled();
});
