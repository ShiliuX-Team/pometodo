import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {StatusManager} from './StatusManager';
describe('auxiliary status rows',()=>{
 it('uses category-style eye buttons with hidden semantics, not switches',()=>{
  const html=renderToStaticMarkup(<StatusManager auxiliaryOnly order={['today','pending','in_progress','completed']} labels={{}} hidden={['archived']} saving={false} onSave={async()=>({ok:true})}/>);
  expect(html).not.toContain('role="switch"');expect(html).not.toContain('workflow-switch-track');
  expect(html).toContain('aria-label="隐藏今日"');expect(html).toContain('aria-label="显示已搁置"');
  expect(html).toContain('visibility-toggle');expect(html).toContain('aria-pressed="true"');
  expect(html).toContain('今日名称');expect(html).toContain('已搁置名称');
 });
});
