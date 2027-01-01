"use client";
// 전역 "공통/앱별" 설정 읽기/쓰기 도우미. 사업자번호와 무관한 전역 1행을 다룬다.
// 각 앱이 소스로 직접 소비하므로 상대경로 /api/common-fields 는 그 앱의 저장통로로 연결된다.
import type { CommonFieldOverride } from "../unified/sections";
import { checkApiResult, failureReason, makePersistError } from "./persist-failure";

const EMPTY: CommonFieldOverride = { extra: [], excluded: [] };
let cache: CommonFieldOverride | null = null;
let inflight: Promise<CommonFieldOverride> | null = null;

function normalize(v: unknown): CommonFieldOverride {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const arr = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  return { extra: arr(o.extra), excluded: arr(o.excluded) };
}

export function getCachedCommonOverride(): CommonFieldOverride {
  return cache ?? EMPTY;
}

// ★실패를 "설정이 비어 있다"로 바꾸지 않는다 — 빈 설정을 기억하면 다음 저장이 3앱 공용 설정을 통째로 덮는다.
async function request(init: RequestInit): Promise<CommonFieldOverride> {
  const res = await fetch("/api/common-fields", init);
  const j = await res.json().catch(() => null);
  const bad = checkApiResult(res, j);
  if (bad !== "none") throw makePersistError(bad, failureReason(bad));
  return (cache = normalize(j.data));
}

/** 서버에서 새로 읽는다. 실패하면 던진다 — 설정을 고치는 화면은 이것으로 읽고, 실패하면 편집을 잠근다. */
export function loadCommonFieldsOverride(): Promise<CommonFieldOverride> {
  return request({ cache: "no-store" });
}

/** 보기용 읽기 — 실패하면 앞 값(없으면 기본 설정)으로 그리고, 실패를 기억하지 않아 다음에 다시 읽는다. */
export function fetchCommonFieldsOverride(): Promise<CommonFieldOverride> {
  if (cache) return Promise.resolve(cache);
  if (inflight) return inflight;
  inflight = refreshCommonFieldsOverride().finally(() => { inflight = null; });
  return inflight;
}

export function refreshCommonFieldsOverride(): Promise<CommonFieldOverride> {
  return loadCommonFieldsOverride().catch(getCachedCommonOverride);
}

/** 저장. 실패하면 던지고 앞 값은 그대로 둔다. */
export function saveCommonFieldsOverride(next: CommonFieldOverride): Promise<CommonFieldOverride> {
  return request({
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ extra: next.extra ?? [], excluded: next.excluded ?? [] }),
  });
}
