import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 2026-12-28 NO.1100: 부품 20곳이 토큰의 대체값을 색 번호(#fff…)로 적어, 화면에 색 번호가 나오면 막는
// 정책 매칭 시험이 ERP 배포 빌드에서 실패할 뻔했다. 대체값은 색 이름(white)으로 적는다.
const UI_DIR = path.join(__dirname);

// 알림 상자의 어두운 판은 밝은 화면에서도 검정이라 토큰이 없다. ERP 의 어두운 화면 규칙이 이 색을 찾아 쓴다.
const ALLOWED: Record<string, string[]> = { "Toast.tsx": ["#171717"] };

// 따옴표 안은 그대로 두고 설명 글만 지운다("image/*" 를 설명 글 시작으로 읽지 않게).
const STRING_OR_COMMENT = /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/.*/g;
// 밑줄(Tailwind 의 빈칸 표기)이 뒤에 붙어도 잡고, 글자 참조(&#8203;)는 지나간다.
const COLOR_NUMBER = /(?<!&)#[0-9a-fA-F]{3,8}(?![0-9a-zA-Z])/g;

function colorNumbers(source: string): string[] {
  return source.replace(STRING_OR_COMMENT, (_all, text?: string) => text ?? "").match(COLOR_NUMBER) ?? [];
}

describe("공용 부품은 색 번호를 직접 적지 않는다", () => {
  const files = readdirSync(UI_DIR).filter((name) => name.endsWith(".tsx") && !name.includes(".test."));

  it("검사할 부품 파일을 실제로 찾는다", () => {
    expect(files.length).toBeGreaterThan(30);
    expect(files).toContain("SegmentedControl.tsx");
  });

  it.each(files)("%s", (name) => {
    const found = colorNumbers(readFileSync(path.join(UI_DIR, name), "utf8"));
    expect(found.filter((color) => !(ALLOWED[name] ?? []).includes(color))).toEqual([]);
  });

  // 보기 글은 Tailwind 가 클래스로 읽지 않는 모양으로 적는다(쓰는 앱의 CSS 에 섞이지 않게).
  it.each([
    ["토큰의 대체값", '"var(--x,#ffffff)"', ["#ffffff"]],
    ["밑줄이 뒤에 붙은 값", '"0_0_1px_#e5e7eb_inset"', ["#e5e7eb"]],
    ["따옴표 안의 /* 뒤", 'x.endsWith("/*"); const c = "#fff"; /** 설명 */', ["#fff"]],
    ["색 이름과 줄 끝 설명", '"var(--x,white)" // 옛 값 #ffffff', []],
    ["설명 글", '/* 주 파랑 #006AFF */ "글"', []],
    ["글자 참조", "<span>&#8203;</span>", []],
  ])("%s", (_name, source, expected) => {
    expect(colorNumbers(source)).toEqual(expected);
  });
});
