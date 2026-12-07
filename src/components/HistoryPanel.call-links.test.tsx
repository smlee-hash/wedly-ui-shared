// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryPanel, type HistoryAdapter } from "./HistoryPanel";
import type { UnifiedComment } from "../unified/history-core";

// 노션 NO.811 — 해피콜 완료 사업장의 통화 정리 글(Vera)이 「[녹음] <주소>」·「[대화 기록] <주소>」 줄을 남기는데,
// ERP 정책자금·통합 DB 관리의 기존 업체 상세창(공용 HistoryPanel)은 그 줄을 눌리지 않는 글자 주소로 그렸다.
// 이미지 줄처럼 줄 전체가 그 모양이고 http(s) 주소일 때만 「녹음 듣기」·「대화 기록 열기」 링크로 그린다.

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const comment = (text: string): UnifiedComment => ({
  id: "c1",
  name: "Vera",
  text,
  createdAt: "2026-11-25T03:00:00.000Z",
  source: "erp",
});

// AI 정리본(recap)이 붙은 글 — 정리 카드로 그려지고 원본 본문은 접힌 「원본 메모」 서랍 안에 들어간다.
const recapComment = (text: string): UnifiedComment => ({
  ...comment(text),
  recap: {
    v: 1,
    kind: "call",
    headline: "신청 서류 다시 안내",
    facts: [{ label: "통화", value: "채널톡 11/24 14:02" }],
    nextSteps: [],
  },
});

const render = async (comments: UnifiedComment[]) => {
  const adapter: HistoryAdapter = {
    fetch: vi.fn(async () => ({ comments })),
    create: vi.fn(async () => comments),
    edit: vi.fn(async () => comments),
    remove: vi.fn(async () => comments),
  };
  await act(async () => {
    root.render(
      <HistoryPanel adapter={adapter} currentUserName="나" confirmDialog={async () => true} alertDialog={() => {}} />,
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
};

const links = () => [...container.querySelectorAll("a")].filter((a) => !a.querySelector("img"));
const linkByText = (text: string) => links().find((a) => a.textContent?.trim() === text);
const originalDrawerButton = () =>
  [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("원본 메모"))!;

describe("히스토리 녹음·대화 기록 줄", () => {
  it("[녹음]·[대화 기록] 줄은 새 창으로 여는 링크, 나머지 줄은 글자 그대로", async () => {
    await render([
      comment(
        [
          "통화: 채널톡 11/24 14:02 · 3분 12초 · 담당 김담당",
          "[녹음] https://example.com/rec/a1",
          "[대화 기록] https://tiro.ooo/n/xyz",
          "요약: 신청 서류 다시 안내",
        ].join("\n"),
      ),
    ]);

    expect(links().map((a) => a.textContent?.trim())).toEqual(["녹음 듣기", "대화 기록 열기"]);
    const rec = linkByText("녹음 듣기")!;
    expect(rec.getAttribute("href")).toBe("https://example.com/rec/a1");
    expect(rec.getAttribute("target")).toBe("_blank");
    expect(rec.getAttribute("rel")).toBe("noopener noreferrer");

    const tr = linkByText("대화 기록 열기")!;
    expect(tr.getAttribute("href")).toBe("https://tiro.ooo/n/xyz");
    expect(tr.getAttribute("target")).toBe("_blank");

    const body = container.textContent ?? "";
    expect(body).toContain("통화: 채널톡 11/24 14:02 · 3분 12초 · 담당 김담당");
    expect(body).toContain("요약: 신청 서류 다시 안내");
    // 주소 글자는 더 이상 본문에 그대로 찍히지 않는다.
    expect(body).not.toContain("[녹음] https://example.com/rec/a1");
    expect(body).not.toContain("[대화 기록] https://tiro.ooo/n/xyz");
  });

  it("형제 앱의 파일 주소는 이미지 줄처럼 자기 앱 경로로 바꿔 연다", async () => {
    await render([comment(`[녹음] https://wedly-hive-collab-production-1dce.up.railway.app/api/upload/rec123`)]);
    // jsdom 의 location.origin 은 http://localhost:3000 류라 형제 앱 https 주소는 자기 경로로 바뀐다.
    expect(linkByText("녹음 듣기")!.getAttribute("href")).toBe("/api/upload/rec123");
  });

  it("가운데 적힌 표시·http(s) 가 아닌 주소는 링크로 만들지 않는다", async () => {
    await render([comment(["메모 [녹음] https://example.com/rec/a1", "[녹음] javascript:alert(1)"].join("\n"))]);
    expect(links()).toHaveLength(0);
    const body = container.textContent ?? "";
    expect(body).toContain("메모 [녹음] https://example.com/rec/a1");
    expect(body).toContain("[녹음] javascript:alert(1)");
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("이미지 줄은 그대로 썸네일", async () => {
    await render([comment(["사진", "[이미지] https://example.com/a.png"].join("\n"))]);
    const imgs = [...container.querySelectorAll("img[alt='첨부 이미지']")];
    expect(imgs).toHaveLength(1);
    expect(imgs[0].closest("a")!.getAttribute("href")).toBe("https://example.com/a.png");
    expect(links()).toHaveLength(0);
  });
});

// 노션 NO.811 후속 — 해피콜 글은 거의 다 AI 정리본이 붙어 원본이 접힌 서랍에 들어간다.
// 통화 링크는 서랍을 펼치지 않아도 카드 위쪽에서 바로 눌러 열려야 한다.
describe("정리본 카드의 통화 링크", () => {
  it("원본 메모를 펼치기 전에도 녹음 듣기·대화 기록 열기 링크가 보인다", async () => {
    await render([
      recapComment(
        [
          "통화: 채널톡 11/24 14:02 · 3분 12초 · 담당 김담당",
          "[녹음] https://example.com/rec/a1",
          "[대화 기록] https://tiro.ooo/n/xyz",
          "요약: 신청 서류 다시 안내",
        ].join("\n"),
      ),
    ]);

    // 서랍이 접힌 채: 카드 위쪽 링크 두 개뿐이다.
    expect(originalDrawerButton().getAttribute("aria-expanded")).toBe("false");
    expect(links().map((a) => a.textContent?.trim())).toEqual(["녹음 듣기", "대화 기록 열기"]);
    const rec = linkByText("녹음 듣기")!;
    expect(rec.getAttribute("href")).toBe("https://example.com/rec/a1");
    expect(rec.getAttribute("target")).toBe("_blank");
    expect(rec.getAttribute("rel")).toBe("noopener noreferrer");
    const tr = linkByText("대화 기록 열기")!;
    expect(tr.getAttribute("href")).toBe("https://tiro.ooo/n/xyz");
    expect(tr.getAttribute("target")).toBe("_blank");
    expect(tr.getAttribute("rel")).toBe("noopener noreferrer");
    // 원본 본문은 아직 접혀 있어 본문 글자는 보이지 않는다(링크는 접힌 서랍 바깥에 있다).
    expect(container.textContent).not.toContain("요약: 신청 서류 다시 안내");
    expect(container.textContent).not.toContain("[녹음] https://example.com/rec/a1");

    // 서랍을 펼치면 원본 안 링크가 그대로 한 번 더 나온다(원본은 직원이 적은 그대로).
    await act(async () => {
      originalDrawerButton().click();
    });
    expect(originalDrawerButton().getAttribute("aria-expanded")).toBe("true");
    expect(links().map((a) => a.textContent?.trim())).toEqual([
      "녹음 듣기",
      "대화 기록 열기",
      "녹음 듣기",
      "대화 기록 열기",
    ]);
    expect(container.textContent).toContain("요약: 신청 서류 다시 안내");
  });

  it("통화 줄이 없는 정리본 글은 서랍을 펼치기 전 링크가 없다", async () => {
    await render([recapComment(["통화: 채널톡 11/24 14:02", "요약: 신청 서류 다시 안내"].join("\n"))]);
    expect(originalDrawerButton().getAttribute("aria-expanded")).toBe("false");
    expect(links()).toHaveLength(0);
    expect(container.querySelector("a")).toBeNull();
  });

  it("정리본 글에 http(s) 가 아닌 [녹음] 줄이 있어도 링크를 만들지 않는다", async () => {
    await render([recapComment(["통화: 채널톡 11/24 14:02", "[녹음] javascript:alert(1)"].join("\n"))]);
    expect(links()).toHaveLength(0);
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();

    // 서랍을 펼쳐도 글자 그대로일 뿐 링크가 되지 않는다.
    await act(async () => {
      originalDrawerButton().click();
    });
    expect(links()).toHaveLength(0);
    expect(container.textContent).toContain("[녹음] javascript:alert(1)");
  });
});
