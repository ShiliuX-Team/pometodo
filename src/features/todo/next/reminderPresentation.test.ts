import {afterEach,describe,expect,it} from "vitest";
import {getReminderPresentation} from "./reminderPresentation";

const originalTimezone=process.env.TZ;
afterEach(()=>{if(originalTimezone===undefined)delete process.env.TZ;else process.env.TZ=originalTimezone;});

describe("提醒短摘要",()=>{
  it("近期用本地今天、明天、后天，其余显示月日且保留完整时刻",()=>{
    const now=new Date(2026,9,17,22,10);
    expect(getReminderPresentation("2026-10-17T17:35",now)).toEqual({summary:"今天17:35",compact:"17:35",full:"2026-10-17 17:35"});
    expect(getReminderPresentation("2026-10-18T17:35",now)?.summary).toBe("明天17:35");
    expect(getReminderPresentation("2026-10-19T17:35",now)?.summary).toBe("后天17:35");
    expect(getReminderPresentation("2026-10-20T17:35",now)?.summary).toBe("10月20日 17:35");
    expect(getReminderPresentation("2026-10-16T17:35",now)?.summary).toBe("10月16日 17:35");
  });

  it("跨年保留年份，不把仅日期或非法时刻显示成已设提醒",()=>{
    const now=new Date(2026,11,31,23,50);
    expect(getReminderPresentation("2027-01-01T00:05",now)?.summary).toBe("2027年1月1日 00:05");
    for(const value of ["",null,undefined,"garbage","2026-10-17","2026-02-30T17:35","2026-10-17T24:00","2026-10-17T17:99"])
      expect(getReminderPresentation(value,now)).toBeNull();
    expect(getReminderPresentation("2026-10-17T17:35",new Date(Number.NaN))).toBeNull();
  });

  it("ISO时区先转本地显示，不直接截取UTC日期和时钟",()=>{
    process.env.TZ="Asia/Shanghai";
    const now=new Date("2026-10-17T23:50:00+08:00");
    expect(getReminderPresentation("2026-10-17T17:35:00Z",now)).toEqual({summary:"明天01:35",compact:"01:35",full:"2026-10-18 01:35"});
  });

  it("夏令时23小时日仍按本地日历算后天，不按48小时窗口猜日期",()=>{
    process.env.TZ="America/New_York";
    const now=new Date("2026-03-07T23:50:00-05:00");
    const target="2026-03-09T00:05:00-04:00";
    expect(new Date(target).getTimezoneOffset()).not.toBe(now.getTimezoneOffset());
    expect(getReminderPresentation(target,now)?.summary).toBe("后天00:05");
  });

  it("夏令时25小时日不影响明天、后天判断",()=>{
    process.env.TZ="America/New_York";
    const now=new Date("2026-10-31T23:50:00-04:00");
    expect(getReminderPresentation("2026-11-01T23:55:00-05:00",now)?.summary).toBe("明天23:55");
    expect(getReminderPresentation("2026-11-02T00:05:00-05:00",now)?.summary).toBe("后天00:05");
  });
});
