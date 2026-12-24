/** 只呈现真实完成时间，不以修改或接收时间补造。 */
export function completionTimeLabel(value:string|null|undefined,now:Date=new Date()):string {
 const date=value?new Date(value):null;
 if(!date||!Number.isFinite(date.getTime()))return '完成时间未知';
 const key=(day:Date)=>`${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
 const yesterday=new Date(now);yesterday.setDate(yesterday.getDate()-1);
 const label=key(date)===key(now)?'今天':key(date)===key(yesterday)?'昨天':`${date.getFullYear()===now.getFullYear()?'':date.getFullYear()+'年'}${date.getMonth()+1}月${date.getDate()}日`;
 return `完成于 ${label} ${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`;
}
