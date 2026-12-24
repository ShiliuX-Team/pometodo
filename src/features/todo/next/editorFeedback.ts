export type ReminderDetail = "full"|"compact"|"icon";

export function reminderEditorHint(date:string,time:string,editing:boolean,snoozeNote?:string):string {
  return editing?"输入1430，即14:30（下午2:30）":snoozeNote||(date&&!time?"选择具体时间后生效":"");
}

export function reminderDetailForSpace(width:number,left:number,right:Record<ReminderDetail,number>,gap:number):ReminderDetail {
  return (["full","compact","icon"] as const).find(detail=>left+right[detail]+gap<=width+.5)??"icon";
}

/** Reuse the task-card approach: measure natural widths, then pick a detail level.
 * The full row is the constraint, never the reminder's already-shrunk box. */
export function fitEditorReminder(row:HTMLElement):void {
  const tools=row.querySelector<HTMLElement>(".quick-date-tools"),reminder=row.querySelector<HTMLElement>(".editor-reminder-controls");
  if(!tools||!reminder)return;
  const leftRow=tools.firstElementChild as HTMLElement|null;
  if(!leftRow)return;
  const visible=Array.from(leftRow.children).filter((el):el is HTMLElement=>el instanceof HTMLElement&&getComputedStyle(el).display!=="none");
  const left=visible.reduce((sum,el)=>{
    const style=getComputedStyle(el),label=el.classList.contains("editor-date-summary")?el.firstElementChild as HTMLElement|null:null;
    return sum+(label?label.scrollWidth+(parseFloat(style.paddingLeft)||0)+(parseFloat(style.paddingRight)||0):el.scrollWidth)
      +(parseFloat(style.borderLeftWidth)||0)+(parseFloat(style.borderRightWidth)||0);
  },0)+(parseFloat(getComputedStyle(leftRow).columnGap)||0)*Math.max(0,visible.length-1);
  const widths={} as Record<ReminderDetail,number>;
  for(const detail of ["full","compact","icon"] as const){row.dataset.reminderDetail=detail;widths[detail]=reminder.offsetWidth;}
  const style=getComputedStyle(row),width=row.clientWidth-(parseFloat(style.paddingLeft)||0)-(parseFloat(style.paddingRight)||0);
  row.dataset.reminderDetail=reminderDetailForSpace(width,left,widths,parseFloat(style.columnGap)||0);
}
