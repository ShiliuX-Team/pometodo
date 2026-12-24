import {useLayoutEffect,useRef} from 'react';
import type {SelectionReceipt as Receipt,SelectionServices} from '../../contracts/selectionCapture';
import {WorkspaceFeedback} from '../todo/next/WorkspaceFeedback';
export function SelectionReceipt({receipt,services}:{receipt:Receipt;services:SelectionServices}){
 const root=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{let first=0,second=0,active=true;first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>{if(!active)return;const box=root.current?.querySelector('.feedback-bar')?.getBoundingClientRect();if(box)void services.receiptPresent(receipt.id,box.width+48,box.height+36).catch(()=>{});});});return()=>{active=false;cancelAnimationFrame(first);cancelAnimationFrame(second);};},[receipt.id,services]);
 return <div className="pometodo-portal sc-receipt" ref={root}><WorkspaceFeedback message={{text:receipt.text,tone:'success'}} onDismiss={()=>void services.receiptDismiss(receipt.id).catch(()=>{})}/></div>;
}
