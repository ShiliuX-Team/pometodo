import type {SelectionActionItem} from '../../contracts/selectionCapture';
import type {TodoDraft,TodoRecognitionDraft} from '../../contracts/todo';
export const actionLabels={generate:'生成待办',copy:'复制',readAloud:'朗读',translate:'翻译',append:'追加到已有待办'};
export function toolbarActions(items:SelectionActionItem[],limit=4){const visible=items.filter(item=>item.visible);return{inline:visible.slice(0,limit),more:visible.slice(limit)};}
export function reorderActions<T>(items:T[],from:number,to:number):T[]{const result=[...items];if(from<0||to<0||from>=items.length||to>=items.length)return result;const[moved]=result.splice(from,1);result.splice(to,0,moved);return result;}
export interface CaptureDraft extends TodoDraft {key:string;date:string;time:string}
export function makeDrafts(items:TodoRecognitionDraft[],now=new Date().toISOString()):CaptureDraft[]{
 return items.map((item,index)=>{const due=item.dueAt??'',stamp=due?new Date(due):null,valid=stamp&&!Number.isNaN(stamp.getTime()),date=/^\d{4}-\d{2}-\d{2}$/.test(due)?due:valid?`${stamp.getFullYear()}-${String(stamp.getMonth()+1).padStart(2,'0')}-${String(stamp.getDate()).padStart(2,'0')}`:'',time=valid&&due.includes('T')?`${String(stamp.getHours()).padStart(2,'0')}:${String(stamp.getMinutes()).padStart(2,'0')}`:'';return{key:`draft-${index}`,customerName:item.customerName??'',title:item.title??'',note:item.note??'',receivedAt:item.receivedAt??now,dueAt:due||null,attachmentPaths:[],category:'',date,time:time==='00:00'?'':time};});
}
export function savedDraft(draft:CaptureDraft):TodoDraft {const{key,date,time,...result}=draft;return{...result,title:result.title.trim(),dueAt:date?new Date(`${date}T${time||'00:00'}:00`).toISOString():null};}
/** 复用 PomeType 的按句分段思路，限定400 UTF16；保留每段原文供原生归属核验。 */
export function speechChunks(text:string):string[]{const chunks:string[]=[];let rest=text;while(rest.length){if(rest.length<=400){chunks.push(rest);break;}let cut=400;const prefix=rest.slice(0,400);const sentence=Math.max(prefix.lastIndexOf('。'),prefix.lastIndexOf('！'),prefix.lastIndexOf('？'),prefix.lastIndexOf('\n'),prefix.lastIndexOf('. '));if(sentence>=100)cut=sentence+1;if(/[\uD800-\uDBFF]/.test(rest[cut-1]))cut--;chunks.push(rest.slice(0,cut));rest=rest.slice(cut);}return chunks.filter(chunk=>chunk.trim());}
