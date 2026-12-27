import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertDesignAppGate, checkAppStylesheet, checkInstalledPin, checkLatestLedger, checkRootLayout, checkRuntimeDependencies, checkStorybookPreview,
  designReplacements, readSharedLedger, runDesignAppGate, STYLE_ENTRY,
} from "./app-gate.mjs";

const GOOD_LAYOUT = `
import { Inter } from "next/font/google";
const inter = Inter({ variable: "--font-inter", axes: ["opsz"] });
export default function RootLayout({ children }) {
  return (
    <html lang="ko" className={inter.variable} data-wedly-design="wedly">
      <head><link rel="stylesheet" href="/fonts/pretendard/subset.css" /></head>
      <body><WedlyDesignProvider>{children}</WedlyDesignProvider></body>
    </html>
  );
}`;
const GOOD_CSS = `@import "${STYLE_ENTRY}";\n@source "./x";\n:root { --a: 1; }`;
const ledger = { ...readSharedLedger(), runtimeDependencies: ["motion"] };
const folders: string[] = [];

function app(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), "design-app-"));
  folders.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  }
  return root;
}
const goodFiles = {
  "src/app/layout.tsx": GOOD_LAYOUT,
  "src/app/globals.css": GOOD_CSS,
  "node_modules/@wedly/ui-shared/package.json": "{}",
  "node_modules/motion/package.json": "{}",
};

afterEach(() => {
  while (folders.length > 0) rmSync(folders.pop()!, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe("앱 디자인 연결 검사", () => {
  it("표식·감싸개·글꼴·단일 스타일 입구·꾸러미가 모두 있으면 통과한다", async () => {
    const result = await runDesignAppGate({ root: app(goodFiles), ledger, latest: false });
    expect(result).toMatchObject({ ok: true, errors: [], warnings: [] });
  });

  it("루트 레이아웃에서 하나라도 빠지면 무엇을 넣을지 알려 준다", () => {
    expect(checkRootLayout(GOOD_LAYOUT)).toEqual([]);
    expect(checkRootLayout(GOOD_LAYOUT.replace('data-wedly-design="wedly"', "data-wedly-design='wedly'"))).toEqual([]);
    const cases: [string, string, string][] = [
      [' data-wedly-design="wedly"', "", "표식이 없습니다"],
      ["<WedlyDesignProvider>", "<div>", "감싸개가 없습니다"],
      ["--font-inter", "--font-other", "Inter"],
      ["pretendard", "other", "Pretendard"],
      ["/fonts/pretendard/subset.css", "https://cdn.jsdelivr.net/pretendard.css", "바깥 주소"],
    ];
    for (const [from, to, message] of cases) {
      expect(checkRootLayout(GOOD_LAYOUT.replace(from, to)).join("\n"), message).toContain(message);
    }
    expect(checkRootLayout(`"use client";\n${GOOD_LAYOUT}`).join("\n")).toContain("서버 부품");
    // 주석에 적은 글자는 연결로 치지 않고, 주석 속 <html> 때문에 틀렸다고 하지도 않는다.
    expect(checkRootLayout(`/** <html> 표식은 여기서 단다 */\n${GOOD_LAYOUT}`)).toEqual([]);
    expect(checkRootLayout(GOOD_LAYOUT.replace("<WedlyDesignProvider>", "{/* <WedlyDesignProvider> */}<div>")).join("\n")).toContain("감싸개가 없습니다");
  });

  it("스타일 입구는 맨 위 한 줄만 두고 키트 복사본·겹친 입구를 막는다", () => {
    expect(checkAppStylesheet(GOOD_CSS)).toEqual([]);
    expect(checkAppStylesheet("@import 'tailwindcss';").join("\n")).toMatch(/정확히 한 줄[\s\S]*tailwindcss/);
    expect(checkAppStylesheet(`${GOOD_CSS}\n@import "${STYLE_ENTRY}";`).join("\n")).toContain("지금 2줄");
    expect(checkAppStylesheet(`${GOOD_CSS}\n@import "../styles/boardui/theme.css";`).join("\n")).toContain("키트 스타일");
    expect(checkAppStylesheet(`${GOOD_CSS}\n@import "../styles/sources/next-kit/theme.css";`).join("\n")).toContain("키트 스타일");
    expect(checkAppStylesheet(`@import "./own.css";\n${GOOD_CSS}`).join("\n")).toContain("맨 위");
    expect(checkAppStylesheet(`/* @import "tailwindcss"; */\n${GOOD_CSS}`)).toEqual([]);
  });

  it("Storybook 을 만든 앱은 미리보기 틀에도 감싸개·표식·스타일 입구가 있어야 한다", async () => {
    const preview = `import "${STYLE_ENTRY}";
import { WedlyDesignProvider } from "@wedly/ui-shared/design";
document.documentElement.dataset.wedlyDesign = "wedly";
export default { decorators: [(Story) => <WedlyDesignProvider><Story /></WedlyDesignProvider>] };`;
    const check = (source: string, name = "preview.tsx") => checkStorybookPreview(app({ [`.storybook/${name}`]: source })).join("\n");
    expect(checkStorybookPreview(app(goodFiles))).toEqual([]);
    expect(check(preview)).toBe("");
    expect(check(preview.replace(STYLE_ENTRY, "../src/app/globals.css"))).toBe("");
    expect(check(preview.replace('dataset.wedlyDesign = "wedly"', 'setAttribute("data-wedly-design", "wedly")'))).toBe("");
    expect(check(preview, "main.ts")).toContain("preview.tsx 가 없습니다");
    expect(check(preview.replace(`import "${STYLE_ENTRY}";`, `// import "${STYLE_ENTRY}";`))).toContain("가져오지 않습니다");
    expect(check(preview.replaceAll("<WedlyDesignProvider>", "<div>"))).toContain("감싸지 않습니다");
    expect(check(preview.replace("dataset.wedlyDesign", "title"))).toContain("표식을 달지 않습니다");
    const gate = await runDesignAppGate({ root: app({ ...goodFiles, ".storybook/preview.tsx": "export default {};" }), ledger, latest: false });
    expect(gate.errors).toHaveLength(3);
  });

  it("앱에 남은 키트 스타일 복사본과 빠진 꾸러미, 두 벌 설치된 React 를 막는다", async () => {
    const root = app({
      ...goodFiles,
      "src/styles/boardui/theme.css": "",
      "node_modules/@wedly/ui-shared/node_modules/react/package.json": "{}",
    });
    rmSync(path.join(root, "node_modules/motion"), { recursive: true });
    const { errors } = await runDesignAppGate({ root, ledger, latest: false });
    expect(errors.join("\n")).toMatch(/복사본이 남아[\s\S]*꾸러미 motion[\s\S]*react 이 두 벌/);
    await expect(assertDesignAppGate({ root, ledger, latest: false })).rejects.toThrow("디자인 연결 검사 실패 3건");
  });

  it("공용 꾸러미 안쪽에 설치된 꾸러미도 설치된 것으로 본다", () => {
    const root = app({ "node_modules/@wedly/ui-shared/node_modules/motion/package.json": "{}" });
    expect(checkRuntimeDependencies({ root, packageRoot: path.join(root, "node_modules/@wedly/ui-shared"), ledger })).toEqual([]);
  });

  it("핀·잠금 파일·설치본이 어긋나면 경고한다", () => {
    const url = (letter: string) => `git+ssh://git@github.com/smlee-hash/wedly-ui-shared.git#${letter.repeat(40)}`;
    const lock = (letter: string) => JSON.stringify({ packages: { "node_modules/@wedly/ui-shared": { resolved: url(letter) } } });
    const root = app({
      "package.json": JSON.stringify({ dependencies: { "@wedly/ui-shared": `github:smlee-hash/wedly-ui-shared#${"a".repeat(40)}` } }),
      "package-lock.json": lock("b"),
      "node_modules/.package-lock.json": lock("c"),
    });
    const { pin, warnings } = checkInstalledPin(root);
    expect(pin).toBe("a".repeat(40));
    expect(warnings).toHaveLength(2);
  });

  it("원장이 최신과 다르거나 확인하지 못하면 경고만 한다", async () => {
    const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await checkLatestLedger(ledger, { fetchImpl: answer({ revision: ledger.revision }) })).toEqual([]);
    expect((await checkLatestLedger(ledger, { fetchImpl: answer({ revision: "newer" }) })).join()).toContain("핀을 올립니다");
    expect((await checkLatestLedger(ledger, { fetchImpl: answer({}, 404) })).join()).toContain("응답 404");
    const broken = vi.fn(async () => { throw new TypeError("network"); }) as unknown as typeof fetch;
    expect((await checkLatestLedger(ledger, { fetchImpl: broken })).join()).toContain("확인하지 못했습니다");
    vi.stubEnv("WEDLY_DESIGN_LEDGER_CHECK", "off");
    expect(await checkLatestLedger(ledger, { fetchImpl: broken })).toEqual([]);
  });

  it("발췌 원장의 모든 부품은 고정 입구로만 안내하고, 옛 부품 하나에 대체품도 하나다", () => {
    const shared = readSharedLedger();
    const replaced = shared.items.flatMap((item: { replaces?: string[] }) => item.replaces ?? []);
    expect(shared.items.every((item: { entry: string; role: string }) => item.entry === `@wedly/ui-shared/design/${item.role}`)).toBe(true);
    expect(new Set(replaced).size).toBe(replaced.length);
    expect(Object.keys(designReplacements(shared))).toHaveLength(replaced.length);
  });
});
