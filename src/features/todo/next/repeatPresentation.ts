import type {RepeatRule} from "../../../contracts/todo";

export const REPEAT_WEEKDAYS=["一","二","三","四","五","六","日"];
export function parseRepeatDate(value:string):Date|null {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value||""))return null;
  const date=new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(+date)&&date.toISOString().slice(0,10)===value?date:null;
}
export function repeatDateLabel(value:string):string {const date=parseRepeatDate(value);return date?`${date.getUTCMonth()+1}月${date.getUTCDate()}日`:"";}
export function presetRepeat(preset:string,date:string):RepeatRule|null {
  const anchor=parseRepeatDate(date);if(preset==="none"||!anchor)return null;
  const units:Record<string,RepeatRule["unit"]>={daily:"day",weekly:"week",monthly:"month",yearly:"year"};
  const unit=units[preset];
  if(!unit)return null;
  return {unit,interval:1,anchor:date,mode:"fixed",weekdays:[(anchor.getUTCDay()+6)%7],monthDay:anchor.getUTCDate(),until:null};
}
export function isValidRepeat(rule:RepeatRule|null|undefined,date:string):boolean {
  if(!rule)return true;
  if(!parseRepeatDate(date)||!parseRepeatDate(rule.anchor)||!["day","week","month","year"].includes(rule.unit)||!["fixed","completion"].includes(rule.mode))return false;
  if(!Number.isInteger(rule.interval)||rule.interval<1||rule.interval>99)return false;
  if(rule.unit==="week"&&rule.mode==="fixed"&&(!Array.isArray(rule.weekdays)||!rule.weekdays.length||rule.weekdays.some(day=>!Number.isInteger(day)||day<0||day>6)))return false;
  if(rule.unit==="month"&&rule.monthDay!=="last"&&(!Number.isInteger(rule.monthDay)||rule.monthDay<1||rule.monthDay>31))return false;
  return !rule.until||!!parseRepeatDate(rule.until)&&rule.until>=date;
}
export const isValidRepeatRule=isValidRepeat;
export function repeatSummary(rule:RepeatRule|null|undefined):string {
  if(!rule)return "不重复";
  const n=rule.interval,unit={day:"天",week:"周",month:"个月",year:"年"}[rule.unit];
  if(rule.mode==="completion")return `完成后隔${n}${unit}`;
  if(rule.unit==="day")return n===1?"每天":`每${n}天`;
  if(rule.unit==="week") {
    const days=[...new Set(rule.weekdays)].sort((a,b)=>a-b);
    if(n===1&&days.join(",")==="0,1,2,3,4")return "周一至周五";
    return n===1?`每周${days.map(day=>REPEAT_WEEKDAYS[day]).join("、")}`:`每${n}周 · 周${days.map(day=>REPEAT_WEEKDAYS[day]).join("、")}`;
  }
  if(rule.unit==="month")return `${n===1?"每月":`每${n}个月`}${rule.monthDay==="last"?"最后一天":`${rule.monthDay}日`}`;
  return `${n===1?"每年":`每${n}年`}${repeatDateLabel(rule.anchor)}`;
}
export function rememberedRepeat(rule:RepeatRule|null|undefined):RepeatRule|null {return rule&&isValidRepeat(rule,rule.anchor)?{...rule,weekdays:[...rule.weekdays],until:null}:null;}
export function reuseRepeat(rule:RepeatRule|null|undefined,date:string):RepeatRule|null {const saved=rememberedRepeat(rule);return saved&&parseRepeatDate(date)?{...saved,anchor:saved.unit==="year"?saved.anchor:date}:null;}
function pattern(rule:RepeatRule|null|undefined):string {
  if(!rule)return "none";
  return JSON.stringify([rule.mode,rule.unit,rule.interval,rule.mode!=="fixed"?null:rule.unit==="week"?[...new Set(rule.weekdays)].sort().join(","):rule.unit==="month"?rule.monthDay:rule.unit==="year"?rule.anchor.slice(5):null]);
}
export const sameRepeatPattern=(a:RepeatRule|null|undefined,b:RepeatRule|null|undefined)=>pattern(a)===pattern(b);
export function repeatChoices(date:string,recent:RepeatRule|null) {
  const last=reuseRepeat(recent,date);
  const options=["none","daily","weekly","monthly"].map(id=>{const rule=presetRepeat(id,date);return {id,rule,recent:!!last&&sameRepeatPattern(rule,last)};});
  return {options,extra:last&&!options.some(item=>item.recent)?last:null};
}
const RECENT_KEY="pometodo:last-repeat:v1";
export function readRecentRepeat():RepeatRule|null {try {return rememberedRepeat(JSON.parse(localStorage.getItem(RECENT_KEY)||"null"));}catch{return null;}}
/** Call only after the task save succeeds. Stores a rule preference, never task content or a deadline. */
export function rememberRepeatRule(rule:RepeatRule|null|undefined):void {const saved=rememberedRepeat(rule);if(saved)try{localStorage.setItem(RECENT_KEY,JSON.stringify(saved));}catch{/* Preference storage is optional. */}}
