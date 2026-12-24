import {describe,expect,it} from "vitest";
import {normalizeTimeInput,stepTime,timePartAt} from "./timeInput";

describe("完整时间输入",()=>{
  it("接受紧凑输入和全角冒号，不替空值设置时间",()=>{
    expect(["0930","9:30","9：30","1430","9",""].map(normalizeTimeInput)).toEqual(["09:30","09:30","09:30","14:30","09:00",""]);
    for(const value of ["24:00","12:60","abc","-1"])expect(normalizeTimeInput(value)).toBeNull();
  });
  it("光标定位时分，步进跨过午夜",()=>{
    expect(timePartAt("09:30",1)).toBe("hour");expect(timePartAt("09:30",4)).toBe("minute");
    expect(stepTime("23:59",1)).toBe("00:00");expect(stepTime("00:00",-1,"hour")).toBe("23:00");
  });
});
