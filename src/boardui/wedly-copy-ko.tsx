"use client";

import type { ReactNode } from "react";
import { TemplateCopyProvider } from "@wedly/ui-shared/boardui/components/foundations/template-copy/template-copy";
import { BOARDUI_KO_EXACT, translateBoardUiToKo } from "./wedly-copy-ko-map";

export { BOARDUI_KO_EXACT, translateBoardUiToKo };

export function WedlyBoardUiProvider({
  children,
  extraDictionary,
}: {
  children: ReactNode;
  extraDictionary?: Readonly<Record<string, string>>;
}) {
  const translate = (text: string) => {
    const trimmed = text.trim();
    if (extraDictionary && Object.hasOwn(extraDictionary, trimmed)) {
      return text.replace(trimmed, extraDictionary[trimmed]);
    }
    return translateBoardUiToKo(text);
  };
  return <TemplateCopyProvider translate={translate}>{children}</TemplateCopyProvider>;
}
