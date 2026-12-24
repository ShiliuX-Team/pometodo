import {describe,it,expect,vi} from "vitest";
import {createPanelFileDropHandlers,panelFileDropRoute,type PanelFileDropEvent,type PanelFileDropRoute} from "./panelFileDrop";

function setup(){
  let route:PanelFileDropRoute="new",blocked=false,active:PanelFileDropRoute|null=null;
  const receive=vi.fn(async(_files:File[],_route:"new"|"draft")=>{});
  const handlers=createPanelFileDropHandlers({route:()=>route,blocked:()=>blocked,onFiles:receive,onActiveChange:value=>{active=value;}});
  const file=new File(["fake"],"虚构.txt");
  const event=(types=["Files"]):PanelFileDropEvent=>({target:null,currentTarget:{} as HTMLElement,dataTransfer:{types,files:[file],dropEffect:"none"} as unknown as DataTransfer,preventDefault:vi.fn(),stopPropagation:vi.fn()});
  return {handlers,receive,event,file,active:()=>active,setRoute:(value:PanelFileDropRoute)=>{route=value;},setBlocked:()=>{blocked=true;}};
}
describe("面板拖入按落点分流",()=>{
  it("背景接文件新建草稿，阻止导航；drop前同步捕获File[]",async()=>{
    const s=setup(),event=s.event();s.handlers.onDragEnterCapture(event);expect(s.active()).toBe("new");
    await s.handlers.onDropCapture(event);expect(s.receive).toHaveBeenCalledWith([s.file],"new");
    expect(event.preventDefault).toHaveBeenCalled();expect(event.stopPropagation).toHaveBeenCalled();expect(s.active()).toBeNull();
  });
  it("进入卡片或编辑器时清面板高亮，把事件交给原入口",async()=>{
    for(const route of ["card","editor"] as const){const s=setup();s.handlers.onDragEnterCapture(s.event());s.setRoute(route);const event=s.event();s.handlers.onDragOverCapture(event);expect(s.active()).toBeNull();await s.handlers.onDropCapture(event);expect(s.receive).not.toHaveBeenCalled();expect(event.stopPropagation).not.toHaveBeenCalled();}
  });
  it("工具区滑到卡片间隙立即清高亮，松手也不新建或导航",async()=>{
    const s=setup();s.handlers.onDragEnterCapture(s.event());expect(s.active()).toBe("new");
    s.setRoute("inactive");const event=s.event();s.handlers.onDragOverCapture(event);
    expect(s.active()).toBeNull();expect(event.dataTransfer?.dropEffect).toBe("none");
    await s.handlers.onDropCapture(event);expect(s.receive).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();expect(event.stopPropagation).toHaveBeenCalled();
  });
  it("编辑页顶部等空白处追加当前草稿，不新建",async()=>{
    const s=setup();s.setRoute("draft");s.handlers.onDragOverCapture(s.event());expect(s.active()).toBe("draft");await s.handlers.onDropCapture(s.event());expect(s.receive).toHaveBeenCalledWith([s.file],"draft");
  });
  it("文本不接管，忙碌时吞Files但不导入",async()=>{
    const s=setup(),text=s.event(["text/plain"]);s.handlers.onDragEnterCapture(text);await s.handlers.onDropCapture(text);expect(text.preventDefault).not.toHaveBeenCalled();expect(s.receive).not.toHaveBeenCalled();
    s.setBlocked();const event=s.event();s.handlers.onDragOverCapture(event);await s.handlers.onDropCapture(event);expect(s.active()).toBeNull();expect(s.receive).not.toHaveBeenCalled();expect(event.stopPropagation).toHaveBeenCalled();
  });
  it("嵌套进出不闪，真正离开和reset都清高亮",()=>{
    const s=setup();s.handlers.onDragEnterCapture(s.event());s.handlers.onDragEnterCapture(s.event());s.handlers.onDragLeaveCapture(s.event());expect(s.active()).toBe("new");s.handlers.onDragLeaveCapture(s.event());expect(s.active()).toBeNull();s.handlers.onDragOverCapture(s.event());s.handlers.reset();expect(s.active()).toBeNull();
  });
  it("同一导入未完成时，第二次drop不会打开另一个草稿",async()=>{
    const s=setup();let release!:()=>void;s.receive.mockImplementationOnce(()=>new Promise<void>(resolve=>{release=resolve;}));
    const first=s.handlers.onDropCapture(s.event());await s.handlers.onDropCapture(s.event());expect(s.receive).toHaveBeenCalledTimes(1);release();await first;
  });
  it("路由限定应用根，编辑优先，普通卡片保持卡片追加",()=>{
    const root={contains:()=>true} as unknown as HTMLElement;
    const el=(selector:string|null)=>({closest:(value:string)=>value===selector?{}:null}) as unknown as Element;
    expect(panelFileDropRoute(el(".task-card"),root,false)).toBe("card");
    expect(panelFileDropRoute(el(".task-card"),root,true)).toBe("draft");
    expect(panelFileDropRoute(el(".add-page"),root,true)).toBe("editor");
    expect(panelFileDropRoute(el("[data-new-task-drop-zone]"),root,false)).toBe("new");
    expect(panelFileDropRoute(el(null),root,false)).toBe("inactive");
    expect(panelFileDropRoute(el(null),{contains:()=>false} as unknown as HTMLElement,false)).toBe("ignore");
  });
  it("窗口内列表上方的标题栏和上沿留白可命中，卡片间隙仍拒收",()=>{
    const root={contains:()=>true,getBoundingClientRect:()=>({top:0,bottom:720}),querySelector:()=>({getBoundingClientRect:()=>({bottom:180,width:400,height:130})})} as unknown as HTMLElement;
    const empty={closest:()=>null} as unknown as Element;
    for(const y of [0,3,40,179])expect(panelFileDropRoute(empty,root,false,y)).toBe("new");
    for(const y of [-1,181,450,721])expect(panelFileDropRoute(empty,root,false,y)).toBe("inactive");
    const card={closest:(selector:string)=>selector===".task-card"?{}:null} as unknown as Element;
    expect(panelFileDropRoute(card,root,false,170)).toBe("card");
  });
});
