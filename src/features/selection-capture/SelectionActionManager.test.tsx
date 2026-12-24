import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {SelectionActionManager} from './SelectionActionManager';
it('reuses row handles and visibility controls, without destructive deletion',()=>{
 const html=renderToStaticMarkup(<SelectionActionManager items={[{id:'translate',visible:false},{id:'generate',visible:true}]} busy={false} onChange={()=>{}}/>);
 expect(html.indexOf('翻译')).toBeLessThan(html.indexOf('生成待办'));
 expect(html).toContain('显示翻译');expect(html).toContain('隐藏生成待办');expect(html).toContain('drag-handle');expect(html).not.toContain('删除');
});
