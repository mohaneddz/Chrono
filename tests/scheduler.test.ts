import { describe, expect, it } from "vitest";
import { buildTaskXml, isoDuration, parseTaskIds, taskNameFor } from "../src/lib/scheduler";
import type { RepeatSpec } from "../src/lib/repeat";

const ROOT = "C:\\Data";
const OTHER_ROOT = "C:\\Elsewhere";

describe("task scheduler bridge", () => {
  it("names tasks per data folder so installs do not touch each other", () => {
    expect(taskNameFor("abc", ROOT)).toMatch(/^Chrono_[0-9a-f]{6}_abc$/);
    expect(taskNameFor("abc", ROOT)).toBe(taskNameFor("abc", "c:\\data"));
    expect(taskNameFor("abc", ROOT)).not.toBe(taskNameFor("abc", OTHER_ROOT));
  });

  it("reads only this folder's alert ids out of schtasks CSV output", () => {
    const csv = [
      '"\\Microsoft\\Windows\\Defrag\\ScheduledDefrag","N/A","Ready"',
      `"\\Chrono\\${taskNameFor("a1b2c3d4e5f6", ROOT)}","11/18/2026 6:30:00 PM","Ready"`,
      `"\\Chrono\\${taskNameFor("ffee00112233", ROOT)}","11/19/2026 9:00:00 AM","Ready"`,
      `"\\Chrono\\${taskNameFor("belongsToOther", OTHER_ROOT)}","N/A","Ready"`,
      '"\\Chrono\\Chrono_legacyid","N/A","Ready"',
      "",
    ].join("\r\n");
    expect([...parseTaskIds(csv, ROOT)].sort()).toEqual(["a1b2c3d4e5f6", "ffee00112233"]);
  });

  it("builds task XML with a local trigger time, catch up and a hidden launch", () => {
    const due = new Date(2026, 10, 18, 14, 5, 9).getTime();
    const xml = buildTaskXml("abc123", due, "C:\\Data\\bin\\fire.ps1", ROOT);
    expect(xml).toContain("<StartBoundary>2026-11-18T14:05:09</StartBoundary>");
    expect(xml).toContain("<EndBoundary>2026-11-25T14:05:09</EndBoundary>");
    expect(xml).toContain("<StartWhenAvailable>true</StartWhenAvailable>");
    expect(xml).toContain("<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>");
    expect(xml).toContain("<DeleteExpiredTaskAfter>P1D</DeleteExpiredTaskAfter>");
    expect(xml).toContain("<Command>conhost.exe</Command>");
    expect(xml).toContain("--headless powershell.exe");
    expect(xml).toContain("-Id abc123");
    expect(xml).toContain(`-Task ${taskNameFor("abc123", ROOT)}`);
    expect(xml).toContain("LeastPrivilege");
  });

  it("escapes paths so odd folder names cannot break the XML", () => {
    const xml = buildTaskXml("abc123", Date.now() + 60_000, 'C:\\Data & "More"\\fire.ps1', "C:\\Data & More");
    expect(xml).toContain("&amp;");
    expect(xml).toContain("&quot;");
    expect(xml).not.toMatch(/Data & More/);
  });
});

describe("recurring triggers", () => {
  const start = new Date(2026, 10, 18, 9, 30, 0).getTime();
  const xmlFor = (repeat: RepeatSpec) => buildTaskXml("rep1", start, "C:\\Data\\bin\\fire.ps1", ROOT, repeat);

  it("formats ISO durations", () => {
    expect(isoDuration(60_000)).toBe("PT1M");
    expect(isoDuration(2 * 3_600_000)).toBe("PT2H");
    expect(isoDuration(90 * 60_000)).toBe("PT1H30M");
    expect(isoDuration(86_400_000)).toBe("P1D");
    expect(isoDuration(86_400_000 + 3_600_000)).toBe("P1DT1H");
  });

  it("repeats an interval with no end and no auto delete", () => {
    const xml = xmlFor({ type: "every", everyMs: 2 * 3_600_000, anchorMs: start });
    expect(xml).toContain("<Interval>PT2H</Interval>");
    expect(xml).toContain("<StopAtDurationEnd>false</StopAtDurationEnd>");
    expect(xml).not.toContain("<EndBoundary>");
    expect(xml).not.toContain("DeleteExpiredTaskAfter");
  });

  it("builds daily, weekly, monthly and yearly calendar triggers", () => {
    expect(xmlFor({ type: "daily", everyDays: 3, hour: 9, minute: 30, anchorMs: start })).toContain(
      "<DaysInterval>3</DaysInterval>",
    );
    const weekly = xmlFor({ type: "weekly", everyWeeks: 2, days: [1, 3, 5], hour: 9, minute: 30, anchorMs: start });
    expect(weekly).toContain("<WeeksInterval>2</WeeksInterval>");
    expect(weekly).toContain("<Monday /><Wednesday /><Friday />");
    const monthly = xmlFor({ type: "monthly", day: 15, hour: 9, minute: 30, anchorMs: start });
    expect(monthly).toContain("<Day>15</Day>");
    expect(monthly).toContain("<January />");
    expect(monthly).toContain("<December />");
    expect(xmlFor({ type: "monthly", day: "last", hour: 9, minute: 30, anchorMs: start })).toContain("<Day>Last</Day>");
    const yearly = xmlFor({ type: "yearly", month: 12, day: 25, hour: 9, minute: 30, anchorMs: start });
    expect(yearly).toContain("<December />");
    expect(yearly).not.toContain("<January />");
  });
});
