"use client";

/**
 * 앱 전체에 하나만 떠 있는 알림 자리. `WedlyDesignProvider` 가 띄운다 — 화면에서 직접 쓰지 않는다.
 *
 * 부품은 고정 입구(`./toast`)로 가져오므로, 원장에서 알림 부품의 키트가 바뀌어도 이 파일은 그대로다.
 * 앱의 모달 가운데 가장 높은 층(z-[99999])보다 위에 둔다. 정하지 않으면 가운데 아래에 뜨는 기존 저장 알림과 겹치지 않게 오른쪽 아래에 뜬다.
 */
import { Toaster, type ToasterProps } from "./toast";

/** 앱마다 승인된 시안이 다른 것만 고른다. 층·읽는 이름·한 번만 그리기는 모든 앱이 같다. */
export type GlobalToasterProps = Pick<ToasterProps, "position" | "limit" | "closeLabel">;

export default function GlobalToaster({ position = "bottom-end", limit, closeLabel = "알림 닫기" }: GlobalToasterProps) {
  return <Toaster position={position} limit={limit} aria-label="알림" closeLabel={closeLabel} className="z-[100000]" />;
}
