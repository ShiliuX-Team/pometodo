import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it} from 'vitest';
import {SelectionCaptureWindow} from './SelectionCaptureWindow';
import type {SelectionSnapshot} from '../../contracts/selectionCapture';
const snapshot:SelectionSnapshot={epoch:1,capture:{id:2,text:'虚构选文',app:'fixture.exe',rect:[0,0,10,10],exact:true},mode:'toolbar',pinned:false,preferences:{enabled:true,excludedApps:[],actions:[{id:'generate',visible:true},{id:'copy',visible:true},{id:'readAloud',visible:true},{id:'translate',visible:true},{id:'append',visible:true}]},status:'',maxHeight:400,theme:'light'};
it('renders only the active surface; hidden windows cannot schedule a resize',()=>{
 expect(renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={snapshot} toolbar={false}/>)).toBe('');
 expect(renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={{...snapshot,mode:'generate'}} toolbar={true}/>)).toBe('');
 const html=renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={snapshot} toolbar={true}/>);
 for(const label of ['生成待办','复制','朗读','翻译','更多划词操作'])expect(html).toContain(label);
 expect(html).not.toContain('role="dialog"');
});
it('keeps a persisted success receipt visible after the selection and editor are cleared',()=>{
 const html=renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={{...snapshot,capture:null,mode:'quiet',receipt:{id:7,text:'已添加成功'}}} toolbar={true}/>);
 expect(html).toContain('已添加成功');expect(html).toContain('role="status"');
});
it('places the append explanation next to the footer action',()=>{
 const html=renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={{...snapshot,mode:'append'}} toolbar={false}/>);
 expect(html.indexOf('选中的文字将追加到备注')).toBeGreaterThan(html.indexOf('<footer'));
 expect(html).toContain('sc-append-hint');
});
it('keeps only the empty message in the body and places retry and manual entry in the footer',()=>{
 const html=renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={{...snapshot,mode:'generate'}} toolbar={false}/>);
 const body=html.slice(html.indexOf('class="sc-body"'),html.indexOf('<footer'));
 const footer=html.slice(html.indexOf('<footer'));
 expect(body).toContain('未能整理出待办');expect(body).not.toContain('重新整理');expect(body).not.toContain('手动填写');
 expect(footer).toContain('aria-label="重新整理"');expect(footer).toContain('class="sc-icon"');expect(footer).toContain('class="sc-save"');expect(footer).toContain('手动填写');expect(footer).not.toContain('保存待办');
});
it('keeps audio status in the toolbar and never renders a separate reading card',()=>{
 const s={...snapshot,speech:{id:5,epoch:1,captureId:2,translated:false,text:'虚构选文',paused:false,phase:'playing'}};
 expect(renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={s} toolbar/>)).toContain('朗读中');
 expect(renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={{...s,mode:'readAloud'}} toolbar={false}/>)).toBe('');
 const translated=renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={{...snapshot,mode:'translate'}} toolbar={false}/>);
 for(const label of ['朗读译文','复制译文','重新翻译'])expect(translated).toContain(`aria-label="${label}"`);
 expect(translated).toContain('sc-language-source');
});
it('keeps a compact audio control after outside dismissal, with pause, resume and close',()=>{
 const speech={id:5,epoch:1,captureId:2,translated:false,text:'虚构选文',paused:false,phase:'playing'};
 const s={...snapshot,capture:null,mode:'quiet',speech};
 const playing=renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={s} toolbar/>);
 expect(playing).toContain('朗读中');expect(playing).toContain('暂停朗读');expect(playing).toContain('关闭朗读');expect(playing).not.toContain('划词工具条');expect(playing).not.toContain('虚构选文');
 const paused=renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={{...s,speech:{...speech,paused:true}}} toolbar/>);
 expect(paused).toContain('继续朗读');expect(paused).not.toContain('朗读中');
 const receipt=renderToStaticMarkup(<SelectionCaptureWindow initialSnapshot={{...s,receipt:{id:7,text:'已追加成功'}}} toolbar/>);
 expect(receipt).toContain('已追加成功');expect(receipt).not.toContain('朗读控制');
});
