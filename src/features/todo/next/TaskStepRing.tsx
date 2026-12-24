import type { ReactElement } from "react";
import type { TodoStep } from "../../../contracts/todo";
import "./task-steps.css";

export function TaskStepRing({steps,title,disabled,onClick}:{steps:readonly TodoStep[];title:string;disabled?:boolean;onClick():void}):ReactElement|null {
  const valid = steps.filter(step=>step.text.trim());
  if (!valid.length) return null;
  const done = valid.filter(step=>step.completed).length;
  const circumference = 2*Math.PI*9;
  const segment = circumference/valid.length;
  const gap = valid.length === 1 ? 0 : Math.min(2.8,segment*.32);
  return <button type="button" className="task-step-ring" disabled={disabled}
    aria-label={`查看${title}的步骤，已完成${done}/${valid.length}步`} title={`步骤：已完成${done}/${valid.length}`}
    onClick={event=>{event.stopPropagation();onClick();}}>
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
      {valid.map((step,index)=><circle key={step.id} className={index<done?"is-done":""} cx="12" cy="12" r="9"
        strokeDasharray={`${segment-gap} ${circumference-segment+gap}`} transform={`rotate(${-90+gap/circumference*180+index*360/valid.length} 12 12)`}/>)}</svg>
  </button>;
}
