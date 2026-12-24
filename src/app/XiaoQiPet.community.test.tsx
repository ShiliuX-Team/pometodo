import { expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { XiaoQiPet } from "./XiaoQiPet";

test("neutral renderer receives the reminder state without original artwork", () => {
  const awake = renderToStaticMarkup(<XiaoQiPet label="提醒" stateId="03" facing="left" />);
  const sleepy = renderToStaticMarkup(<XiaoQiPet label="休息" stateId="01" facing="right" sketch />);
  expect(awake).toContain('data-state="03"');
  expect(awake).toContain('<rect x="9" y="12" width="6" height="8"');
  expect(sleepy).toContain('data-state="01"');
  expect(sleepy).toContain('<rect x="17" y="16" width="6" height="2"');
});