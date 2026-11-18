import { describe, expect, it } from "vitest";
import { buildTaskXml, parseTaskIds } from "../src/lib/scheduler";

describe("task scheduler bridge", () => {
  it("reads chrono task ids out of schtasks CSV output", () => {
    const csv = [
      '"\\Microsoft\\Windows\\Defrag\\ScheduledDefrag","N/A","Ready"',
      '"\\Chrono\\Chrono_a1b2c3d4e5f6","11/18/2026 6:30:00 PM","Ready"',
      '"\\Chrono\\Chrono_ffee00112233","11/19/2026 9:00:00 AM","Ready"',
      '"\\Chrono\\Other","N/A","Ready"',
      "",
    ].join("\r\n");
    expect([...parseTaskIds(csv)].sort()).toEqual(["a1b2c3d4e5f6", "ffee00112233"]);
  });

  it("builds task XML with a local trigger time, catch up and a hidden launch", () => {
    const due = new Date(2026, 10, 18, 14, 5, 9).getTime();
    const xml = buildTaskXml("abc123", due, "C:\\Data\\bin\\fire.ps1", "C:\\Data");
    expect(xml).toContain("<StartBoundary>2026-11-18T14:05:09</StartBoundary>");
    expect(xml).toContain("<EndBoundary>2026-11-25T14:05:09</EndBoundary>");
    expect(xml).toContain("<StartWhenAvailable>true</StartWhenAvailable>");
    expect(xml).toContain("<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>");
    expect(xml).toContain("<Command>conhost.exe</Command>");
    expect(xml).toContain("--headless powershell.exe");
    expect(xml).toContain("-Id abc123");
    expect(xml).toContain("LeastPrivilege");
  });

  it("escapes paths so odd folder names cannot break the XML", () => {
    const xml = buildTaskXml("abc123", Date.now() + 60_000, 'C:\\Data & "More"\\fire.ps1', "C:\\Data & More");
    expect(xml).toContain("&amp;");
    expect(xml).toContain("&quot;");
    expect(xml).not.toMatch(/Data & More/);
  });
});
