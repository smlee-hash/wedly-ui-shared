"use client";

import { lazy, Suspense, useSyncExternalStore, type ReactNode } from "react";
import { sharedDesignAdapters, type DesignKitAdapter } from "./adapters";

/** 알림 부품은 첫 화면을 그린 뒤에 내려받는다. 알림을 안 쓰는 기존 화면·고객 화면의 첫 용량을 늘리지 않는다. */
const GlobalToaster = lazy(() => import("./global-toaster"));

const neverChanges = () => () => {};

function ToasterAfterMount() {
  const mounted = useSyncExternalStore(neverChanges, () => true, () => false);
  return mounted ? <Suspense fallback={null}><GlobalToaster /></Suspense> : null;
}

export interface WedlyDesignProviderProps {
  children: ReactNode;
  /** 앱 안에만 둘 수 있는 키트(예: ERP 전용 유료 부품)의 어댑터. 공용 어댑터 안쪽에 겹친다. */
  extraAdapters?: readonly DesignKitAdapter[];
}

/**
 * 앱 루트(`src/app/layout.tsx`)에 한 번만 두는 WEDLY 디자인 감싸개.
 *
 * 태그를 더하지 않아 기존 화면의 배치는 그대로다. 앱의 `<html>` 에는 `data-wedly-design="wedly"` 를 함께 붙인다.
 * 화면에서는 `@wedly/ui-shared/design/toast` 의 `toast()` 만 부른다. `<Toaster />` 를 화면마다 두지 않는다.
 */
export function WedlyDesignProvider({ children, extraAdapters = [] }: WedlyDesignProviderProps) {
  const content = [...sharedDesignAdapters, ...extraAdapters].reduceRight<ReactNode>(
    (inner, { Provider }) => (Provider ? <Provider>{inner}</Provider> : inner),
    children,
  );
  return (
    <>
      {content}
      <ToasterAfterMount />
    </>
  );
}
