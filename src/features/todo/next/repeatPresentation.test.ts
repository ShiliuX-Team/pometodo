import {describe,expect,it} from "vitest";
import {presetRepeat,repeatSummary,isValidRepeat,rememberedRepeat,reuseRepeat,repeatChoices} from "./repeatPresentation";

describe("重复设置展示",()=>{
  it("按所选日期提供预设并保持轻量摘要",()=>{
    const weekly=presetRepeat("weekly","2026-10-16")!;
    expect(weekly.weekdays).toEqual([4]);expect(repeatSummary(weekly)).toBe("每周五");
    expect(repeatSummary(presetRepeat("monthly","2026-10-31"))).toBe("每月31日");
    expect(isValidRepeat({...weekly,interval:0},"2026-10-16")).toBe(false);
    expect(isValidRepeat({...weekly,until:"2026-10-15"},"2026-10-16")).toBe(false);
  });
  it("近期偏好不保留任务截止日期，复用按新日期重锚定，常用项不重复",()=>{
    const daily={...presetRepeat("daily","2026-10-16")!,until:"2026-10-30"};
    expect(rememberedRepeat(daily)?.until).toBeNull();
    expect(reuseRepeat(daily,"2026-11-02")?.anchor).toBe("2026-11-02");
    const choices=repeatChoices("2026-11-02",daily);
    expect(choices.extra).toBeNull();expect(choices.options.filter(item=>item.recent)).toHaveLength(1);
  });
});
