"use client";
// 이 앱에서 숨긴 기본정보 칸(라벨) 목록 읽기/쓰기 도우미. 사업자번호와 무관한 "이 앱 전역" 1행.
// 각 앱이 소스로 직접 소비하므로 상대경로 /api/column-visibility 는 그 앱의 저장통로(그 앱 키)로 연결된다.

const EMPTY: string[] = [];
let cache: string[] | null = null;
let inflight: Promise<string[]> | null = null;
// 저장 순번: 빠르게 여러 번 켜고 끌 때, 마지막 저장의 서버 응답만 최종값으로 반영한다(늦게 도착한 옛 응답 무시).
let saveSeq = 0;
// 서버가 확인해 준 마지막 값과 그 저장 순번 — 저장이 실패하면 화면에 먼저 그린 값이 아니라 이 값으로 되돌린다.
let confirmed: string[] | null = null;
let confirmedSeq = 0;
// 실패로 끝난 마지막 저장의 순번 — 그 뒤에 앞선 저장이 늦게 성공하면 그 값이 서버에 저장된 값이다.
let failedSeq = 0;

// 값이 바뀌면(저장·강제 새로고침) 구독한 화면에 즉시 알린다.
// → 관리자가 설정을 바꾸면 이미 떠 있는 목록 표·상세창이 새로고침 없이 곧바로 반영된다.
type Listener = (hidden: string[]) => void;
const listeners = new Set<Listener>();

function emit(): void {
  const v = cache ?? EMPTY;
  // Set 복사 후 순회: 알림 도중 구독/해제가 일어나도 안전
  for (const listener of Array.from(listeners)) {
    try {
      listener(v);
    } catch {
      // 한 화면의 오류가 다른 화면 알림을 막지 않도록 무시
    }
  }
}

/** 숨김 목록 변경을 구독한다. 반환된 함수를 호출하면 구독 해제된다. */
export function subscribeHiddenBasicColumns(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function normalize(v: unknown): string[] {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const x = (o as { hidden?: unknown }).hidden;
  return Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : [];
}

// 두 목록이 (순서 무관) 같은 라벨 집합인지 — 불필요한 재알림(다시 그리기)을 건너뛰기 위한 비교
function sameSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = new Set(a);
  for (const x of b) if (!sa.has(x)) return false;
  return true;
}

export function getCachedHiddenBasicColumns(): string[] {
  return cache ?? EMPTY;
}

/** 서버에서 새로 읽는다. 실패하면 던진다 — 설정을 고치는 화면은 이것으로 읽고, 실패하면 편집을 잠근다. */
export async function loadHiddenBasicColumns(): Promise<string[]> {
  const startSeq = saveSeq;
  const r = await fetch("/api/column-visibility", { cache: "no-store" });
  const j = r.ok ? await r.json() : null;
  if (j?.success !== true) throw new Error("숨김 설정을 불러오지 못했습니다.");
  const v = normalize(j.data);
  if (startSeq !== saveSeq) return cache ?? v; // 읽는 사이 새로 저장했으면 늦게 온 옛 값으로 덮지 않는다
  confirmed = v;
  return (cache = v);
}

/** 보기용 읽기 — 실패하면 숨김 없음으로 그리고, 실패를 기억하지 않아 다음에 다시 읽는다. */
export function fetchHiddenBasicColumns(): Promise<string[]> {
  if (cache) return Promise.resolve(cache);
  if (inflight) return inflight;
  inflight = loadHiddenBasicColumns()
    .catch(() => cache ?? EMPTY)
    .finally(() => { inflight = null; });
  return inflight;
}

export function refreshHiddenBasicColumns(): Promise<string[]> {
  return loadHiddenBasicColumns()
    .catch(() => cache ?? EMPTY)
    .then((v) => { emit(); return v; });
}

// 저장: 서버 응답을 기다리지 않고 화면에 먼저 반영(낙관적)한 뒤, 뒤에서 서버에 기록한다.
// → 켜고 끄는 즉시 표·상세창·스위치가 움직여 "뚝뚝 끊김" 없이 매끄럽게 느껴진다.
// 실패하면 서버가 확인해 준 값으로 되돌리고 던진다 — 부르는 화면이 실패를 안내한다.
export async function saveHiddenBasicColumns(next: string[]): Promise<string[]> {
  const optimistic = normalize({ hidden: next });
  cache = optimistic;
  emit(); // 1) 클릭 즉시 화면 반영(서버 기다리지 않음)
  const mySeq = ++saveSeq;
  try {
    const r = await fetch("/api/column-visibility", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hidden: next ?? [] }),
    });
    const j = r.ok ? await r.json() : null;
    if (j?.success !== true) throw new Error("숨김 설정을 저장하지 못했습니다.");
    const v = normalize(j.data);
    if (mySeq > confirmedSeq) {
      confirmed = v;
      confirmedSeq = mySeq;
    }
    // 마지막 저장만 최종 보정한다(늦게 온 옛 응답은 무시). 마지막 저장이 이미 실패했으면 서버가 확인한 값을 보인다.
    if (mySeq === saveSeq || failedSeq === saveSeq) {
      const shown = cache ?? EMPTY;
      cache = confirmed ?? v;
      if (!sameSet(cache, shown)) emit(); // 보이는 값과 다를 때만 다시 알림
    }
    return v;
  } catch (e) {
    if (mySeq === saveSeq) {
      failedSeq = mySeq;
      cache = confirmed;
      emit();
    }
    throw e;
  }
}
