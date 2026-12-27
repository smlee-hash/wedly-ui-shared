import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const FILE = path.join(process.cwd(), "src/nav/SidebarMenuIcon.tsx");
const SRC = fs.readFileSync(FILE, "utf8");

describe("SidebarMenuIcon — ERP·하이브 메뉴 및 이모지 BoardUI Remix Icon 매핑 정적 검증", () => {
  it("ERP 대분류·하위 그룹·핵심 메뉴 ID가 모두 매핑돼 있다", () => {
    for (const key of [
      "pinned", "customer-db", "sales", "consulting", "revenue", "marketing", "internal", "admin-ops",
      "perf", "content", "crm", "ops", "rules",
      "tool-dashboard", "tool-wiki", "tool-revenue-settlement", "tool-incentives",
      "tool-partner-settlement", "tool-withdrawals", "tool-policy-track", "tool-design-system",
      "tool-admin-settings", "tool-users", "tool-security",
    ]) {
      expect(SRC, `ERP key=${key} 누락`).toMatch(new RegExp(`(?:"${key}"|\\b${key})\\s*:`));
    }
  });

  it("하이브 SIDEBAR_MENU 19종 ID가 모두 매핑돼 있다", () => {
    for (const key of [
      "subsidy", "cert", "study-cases", "study-chat", "audio-recordings",
      "manual", "dev-request", "users", "menu-access", "study-references",
      "alimtalk-triggers", "import", "subsidy-report", "trash", "comment-history",
      "restore-backup", "column-tier-links", "partner-settlement", "partner-settlement-viewers",
    ]) {
      expect(SRC, `Hive key=${key} 누락`).toMatch(new RegExp(`(?:"${key}"|\\b${key})\\s*:`));
    }
  });

  it("이모지 폴백 매핑과 기본 폴백(RiFileList2Line)이 정의돼 있다", () => {
    for (const emoji of ["📊", "💰", "🏆", "🧩", "📄", "📞", "🗂️", "💵", "🔐", "🗑️"]) {
      expect(SRC, `emoji=${emoji} 누락`).toContain(`"${emoji}"`);
    }
    expect(SRC).toContain("return RiFileList2Line;");
  });

  it("모든 상대 import 경로가 실제 파일로 존재한다 (tailwind-merge 기반 ../ui/cn 유지)", () => {
    expect(SRC).toContain('from "../ui/cn"');
    const dir = path.dirname(FILE);
    for (const match of SRC.matchAll(/from\s+["'](\.\.?\/[^"']+)["']/g)) {
      const rel = match[1];
      const base = path.resolve(dir, rel);
      const exists = ["", ".ts", ".tsx", ".js", ".mjs"].some((ext) => fs.existsSync(base + ext));
      expect(exists, `상대 import 대상 없음: ${rel}`).toBe(true);
    }
  });
});
