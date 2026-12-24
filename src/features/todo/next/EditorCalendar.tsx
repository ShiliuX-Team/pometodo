import {useEffect,useState,type ReactElement} from "react";
import {CaretLeft,CaretRight} from "./icons";
import {parseRepeatDate,REPEAT_WEEKDAYS} from "./repeatPresentation";

const dateKey=(date:Date)=>date.toISOString().slice(0,10);
export function EditorCalendar({value,onSelect,minDate="",toggleSelected=false}:{value:string;onSelect(value:string):void;minDate?:string;toggleSelected?:boolean}):ReactElement {
  const parsed=parseRepeatDate(value);const localNow=new Date();
  const todayKey=`${localNow.getFullYear()}-${String(localNow.getMonth()+1).padStart(2,"0")}-${String(localNow.getDate()).padStart(2,"0")}`;
  const [cursor,setCursor]=useState(()=>{const base=parsed??parseRepeatDate(todayKey)!;return new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth(),1));});
  useEffect(()=>{if(parsed)setCursor(new Date(Date.UTC(parsed.getUTCFullYear(),parsed.getUTCMonth(),1)));},[value]);
  const year=cursor.getUTCFullYear(),month=cursor.getUTCMonth(),offset=(cursor.getUTCDay()+6)%7,days=new Date(Date.UTC(year,month+1,0)).getUTCDate();
  return <div className="mini-calendar"><div className="mini-calendar-head"><button type="button" className="mini-calendar-nav" aria-label="上一个月" onClick={()=>setCursor(new Date(Date.UTC(year,month-1,1)))}><CaretLeft size={14}/></button><strong>{year} 年 {month+1} 月</strong><button type="button" className="mini-calendar-nav" aria-label="下一个月" onClick={()=>setCursor(new Date(Date.UTC(year,month+1,1)))}><CaretRight size={14}/></button></div><div className="mini-calendar-grid" role="group" aria-label={`${year}年${month+1}月`}>{REPEAT_WEEKDAYS.map(day=><span key={day} className="mini-calendar-weekday" aria-hidden="true">{day}</span>)}{Array.from({length:offset},(_,index)=><span key={`empty-${index}`} aria-hidden="true"/>)}{Array.from({length:days},(_,index)=>{const key=dateKey(new Date(Date.UTC(year,month,index+1)));return <button type="button" key={key} disabled={!!minDate&&key<minDate} className={`mini-calendar-day${key===value?" is-selected":""}${key===todayKey?" is-today":""}`} aria-label={key} aria-pressed={key===value} title={toggleSelected&&key===value?"再次点击取消交付日期":undefined} onClick={()=>onSelect(toggleSelected&&key===value?"":key)}>{index+1}</button>;})}</div></div>;
}
