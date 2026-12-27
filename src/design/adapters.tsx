"use client";

/**
 * 외부 키트를 WEDLY 앱 전체에 입히는 어댑터 명부(NO.1107).
 *
 * 새 키트가 오면 여기 한 줄을 더한다. 앱 루트(layout)는 `WedlyDesignProvider` 하나만 감싸고 있으므로 고치지 않는다.
 * 색 바탕을 켜는 표식은 어댑터가 아니라 앱의 `<html data-wedly-design="wedly">` 하나가 맡는다 —
 * 모달·펼침 메뉴·알림은 감싸개 밖(body 바로 아래)에 그려져서 감싸개 안의 표식을 물려받지 못한다.
 */
import type { ComponentType, ReactNode } from "react";
import { WedlyBoardUiProvider } from "../boardui/wedly-copy-ko";

export interface DesignKitAdapter {
  /** 디자인 원장(kits[].id)과 같은 이름. */
  kit: string;
  /** 한국어 문구·날짜 형식 등을 넣어 주는 감싸개. */
  Provider?: ComponentType<{ children: ReactNode }>;
}

export const sharedDesignAdapters: readonly DesignKitAdapter[] = [
  { kit: "boardui", Provider: WedlyBoardUiProvider },
];
