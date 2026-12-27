/**
 * WEDLY 디자인 고정 입구 — 앱 루트 감싸개.
 *
 * 부품은 역할별 주소로 가져온다: `@wedly/ui-shared/design/<역할>` (예: design/data-table).
 * 어떤 키트의 부품이 연결돼 있는지는 ERP 의 디자인 원장이 정하고, 역할 파일은 원장에서 만들어진다.
 */
export { WedlyDesignProvider, type WedlyDesignProviderProps } from "./provider";
export { sharedDesignAdapters, type DesignKitAdapter } from "./adapters";
