import {expect,it} from 'vitest';
import {toolbarActions,reorderActions,makeDrafts,savedDraft,speechChunks} from './model';
it('presents RFC3339 instants in local time and saves the same instant',()=>{
 const input='2026-10-22T16:00:00Z',instant=new Date(input),draft=makeDrafts([{title:'核对',dueAt:input}])[0];
 expect(draft.date).toBe(`${instant.getFullYear()}-${String(instant.getMonth()+1).padStart(2,'0')}-${String(instant.getDate()).padStart(2,'0')}`);
 expect(new Date(savedDraft(draft).dueAt!).getTime()).toBe(instant.getTime());
});
it('orders visible buttons, keeps overflow append and supports all hidden',()=>{const items=[{id:'generate' as const,visible:true},{id:'copy' as const,visible:false},{id:'append' as const,visible:true}];expect(toolbarActions(items,1).more[0].id).toBe('append');expect(reorderActions(items,2,0)[0].id).toBe('append');expect(toolbarActions(items.map(i=>({...i,visible:false}))).inline).toEqual([]);});
it('deleting one draft preserves independent edits and saves only retained values',()=>{const drafts=makeDrafts([{title:'预算',dueAt:'2026-10-22'},{title:'通知'}]);drafts[1].title='发会议通知';drafts[1].category='真实分类ID';const remaining=drafts.filter(d=>d.key!==drafts[0].key);expect(savedDraft(remaining[0])).toMatchObject({title:'发会议通知',dueAt:null,category:'真实分类ID'});});
it('chunks exact substrings without splitting UTF16 surrogate pairs',()=>{const text=('预算🙂。继续核对。').repeat(200),chunks=speechChunks(text);expect(chunks.join('')).toBe(text);expect(chunks.every(c=>c.length<=400&&!/[\uD800-\uDBFF]$/.test(c))).toBe(true);});
