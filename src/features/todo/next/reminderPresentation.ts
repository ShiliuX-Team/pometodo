import {addLocalDays,toTodoDateInputValue,toTodoDateTimeInputValue} from "../todoModel";

export interface ReminderPresentation {
  /** Visible label at ordinary widths. */
  summary:string;
  /** A tight layout keeps only the clock; the full moment remains in title/aria-label. */
  compact:string;
  full:string;
}

/** Present an already configured reminder; never infer a clock from a date alone.
 * Calendar-day comparison deliberately uses addLocalDays, not elapsed milliseconds:
 * the next local day may be 23 or 25 hours away at a DST boundary.
 */
export function getReminderPresentation(value:string|null|undefined,now=new Date()):ReminderPresentation|null {
  if(!value||!Number.isFinite(now.getTime()))return null;
  const text=value.trim();
  const parts=/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::([0-5]\d)(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/i.exec(text);
  if(!parts||toTodoDateInputValue(parts[1])!==parts[1]||Number(parts[2])>23||Number(parts[3])>59)return null;
  const local=toTodoDateTimeInputValue(text);
  if(!local)return null;
  const date=local.slice(0,10),compact=local.slice(11,16);
  const [year,month,day]=date.split("-").map(Number);
  let dayLabel:string;
  if(year!==now.getFullYear())dayLabel=`${year}年${month}月${day}日 `;
  else {
    const relative=["今天","明天","后天"].find((_,offset)=>toTodoDateInputValue(addLocalDays(now,offset).toISOString())===date);
    dayLabel=relative??`${month}月${day}日 `;
  }
  return {summary:`${dayLabel}${compact}`,compact,full:`${date} ${compact}`};
}
