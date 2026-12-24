import type {SelectionActionItem} from '../../contracts/selectionCapture';
import {useRowDrag} from '../todo/next/useRowDrag';
import {DotsSixVertical,Eye,EyeSlash} from '../todo/next/icons';
import {actionLabels,reorderActions} from './model';
export function SelectionActionManager({items,busy,onChange}:{items:SelectionActionItem[];busy:boolean;onChange(items:SelectionActionItem[]):void}){
 const {listRef,settling,beginDrag,offsetOf,shiftOf,cancelDrag}=useRowDrag({count:items.length,onReorder:(from,to)=>onChange(reorderActions(items,from,to))});
 return <div className={`category-manager selection-action-manager${settling?' is-settling':''}`} ref={listRef} aria-label="划词按钮排序与显示">{items.map((item,index)=>{const offset=offsetOf(index);return <div key={item.id} className={`managed-category${!item.visible?' is-hidden':''}${offset!==null?' is-dragging':''}`} style={{transform:`translateY(${offset??shiftOf(index)}px)`}}>
  <span className="selection-action-name">{actionLabels[item.id]}</span><button type="button" className="drag-handle" disabled={busy} aria-label={`拖动排序${actionLabels[item.id]}`} onPointerDown={event=>beginDrag(event,index)}><DotsSixVertical size={18}/></button>
  <button className="icon-action visibility-toggle" type="button" disabled={busy} aria-label={`${item.visible?'隐藏':'显示'}${actionLabels[item.id]}`} aria-pressed={!item.visible} onClick={()=>{cancelDrag();onChange(items.map(row=>row.id===item.id?{...row,visible:!row.visible}:row));}}>{item.visible?<Eye size={17}/>:<EyeSlash size={17}/>}</button>
 </div>;})}</div>;
}
