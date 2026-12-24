import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {SelectionMoreMenu} from './SelectionMoreMenu';
const callbacks={onAction:()=>{},onExclude:()=>{},onSettings:()=>{}};
it('has no leading divider when no extra action remains',()=>{
 const html=renderToStaticMarkup(<SelectionMoreMenu actions={[]} {...callbacks}/>);
 expect(html).not.toContain('role="separator"');
 expect(html).toContain('在此应用中关闭');expect(html).toContain('更多设置');
});
it('separates extra actions from application settings only when both groups exist',()=>{
 const html=renderToStaticMarkup(<SelectionMoreMenu actions={[{id:'append',visible:true}]} {...callbacks}/>);
 expect(html).toContain('追加到已有待办');expect(html.match(/role="separator"/g)).toHaveLength(1);
 expect(html.indexOf('追加到已有待办')).toBeLessThan(html.indexOf('role="separator"'));
 expect(html.indexOf('role="separator"')).toBeLessThan(html.indexOf('在此应用中关闭'));
});
