import type {SelectionAction,SelectionActionItem} from '../../contracts/selectionCapture';
import {actionLabels} from './model';
export function SelectionMoreMenu({actions,onAction,onExclude,onSettings}:{actions:SelectionActionItem[];onAction(action:SelectionAction):void;onExclude():void;onSettings():void}){
 return <div className="sc-more" role="menu">
  {actions.map(item=><button type="button" role="menuitem" key={item.id} onClick={()=>onAction(item.id)}>{actionLabels[item.id]}</button>)}
  {actions.length>0&&<div className="sc-menu-line" role="separator"/>}
  <button type="button" role="menuitem" onClick={onExclude}>在此应用中关闭</button>
  <button type="button" role="menuitem" onClick={onSettings}>更多设置…</button>
 </div>;
}
