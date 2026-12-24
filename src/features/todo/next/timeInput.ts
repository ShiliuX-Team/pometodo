/** Full clock entry shared by delivery, start and reminder dialogs. */
export function normalizeTimeInput(raw:string):string|null {
  const text=String(raw??"").trim().replace("：",":");
  if(!text)return "";
  let hour:number,minute:number;
  if(/^\d{1,2}:\d{2}$/.test(text))[hour,minute]=text.split(":").map(Number);
  else if(/^\d{1,4}$/.test(text)) {
    if(text.length<=2){hour=Number(text);minute=0;}
    else {hour=Number(text.slice(0,-2));minute=Number(text.slice(-2));}
  } else return null;
  return hour<24&&minute<60?`${String(hour).padStart(2,"0")}:${String(minute).padStart(2,"0")}`:null;
}
export function stepTime(raw:string,amount:number,unit:"hour"|"minute"="minute"):string|null {
  const time=normalizeTimeInput(raw);if(time===null)return null;
  const [hour,minute]=(time||"00:00").split(":").map(Number);
  const total=((hour*60+minute+amount*(unit==="hour"?60:1))%1440+1440)%1440;
  return `${String(Math.floor(total/60)).padStart(2,"0")}:${String(total%60).padStart(2,"0")}`;
}
export function timePartAt(raw:string,caret:number):"hour"|"minute" {
  const text=String(raw??"").replace("：",":"),colon=text.indexOf(":");
  if(colon>=0)return caret<=colon?"hour":"minute";
  const leading=text.length-text.trimStart().length,digits=text.trim().length;
  if(digits<=2)return "hour";
  return Math.max(0,caret-leading)<Math.max(1,digits-2)?"hour":"minute";
}
