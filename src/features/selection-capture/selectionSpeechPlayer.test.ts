import {expect,it,vi} from 'vitest';
import {SelectionSpeechPlayer,type SpeechAudio} from './selectionSpeechPlayer';
import type {SelectionSpeech} from '../../contracts/selectionCapture';
const session:SelectionSpeech={id:1,epoch:1,captureId:1,translated:false,text:'虚构朗读',paused:false,phase:'loading'};
const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};
function fixture(){
 let resolve!:(value:{audioBase64:string})=>void;
 const audio:SpeechAudio={play:vi.fn(async()=>{}),pause:vi.fn(),onended:null,onerror:null};const release=vi.fn(),status=vi.fn();
 const request=vi.fn(()=>new Promise<{audioBase64:string}>(r=>{resolve=r;}));
 const owner=new SelectionSpeechPlayer({request,audio:()=>({player:audio,release}),status});
 return{owner,audio,release,status,resolve:()=>resolve({audioBase64:'fixture'}),request};
}
it('pauses during loading and resumes the same immutable session, without another request',async()=>{
 const f=fixture();f.owner.sync(session);f.owner.sync({...session,paused:true});f.resolve();await flush();expect(f.audio.play).not.toHaveBeenCalled();
 f.owner.sync({...session,paused:false});await flush();expect(f.audio.play).toHaveBeenCalledTimes(1);expect(f.request).toHaveBeenCalledTimes(1);
 f.audio.onended!(new Event('ended'));await flush();expect(f.release).toHaveBeenCalledTimes(1);expect(f.status).toHaveBeenLastCalledWith(1,'ended');
});
it('discards old responses and releases a replaced player exactly once',async()=>{
 const f=fixture();f.owner.sync(session);f.owner.stop();f.resolve();await flush();expect(f.audio.play).not.toHaveBeenCalled();expect(f.release).not.toHaveBeenCalled();
 f.owner.sync({...session,id:2});f.resolve();await flush();f.owner.stop();await flush();expect(f.audio.pause).toHaveBeenCalled();expect(f.release).toHaveBeenCalledTimes(1);expect(f.status).not.toHaveBeenCalledWith(2,'ended');
});
it('does not claim playback if the browser rejects play, and allows resume',async()=>{
 const f=fixture();vi.mocked(f.audio.play).mockRejectedValueOnce(new Error('blocked'));f.owner.sync(session);f.resolve();await flush();
 expect(f.status).toHaveBeenCalledWith(1,'paused');f.owner.sync({...session,paused:false});await flush();expect(f.status).toHaveBeenLastCalledWith(1,'playing');f.owner.stop();
});
it('ignores an old rejected play promise after pause and successful resume',async()=>{
 const f=fixture();let reject!:(error:Error)=>void;
 vi.mocked(f.audio.play).mockImplementationOnce(()=>new Promise<void>((_,r)=>{reject=r;}));
 f.owner.sync(session);f.resolve();await flush();f.owner.sync({...session,paused:true});f.owner.sync({...session,paused:false});await flush();
 reject(new Error('old abort'));await flush();expect(f.status.mock.calls).toEqual([[1,'playing']]);f.owner.stop();
});
