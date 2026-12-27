/**
 * 공용 꾸러미에 받아 둔 키트 원본(`src/boardui`, `src/sources/<키트>`)의 색·접근성 검사(NO.1107).
 *
 * 새로 받거나 고친 원본 파일에 원색·이름 없는 버튼·기본 알림창이 있으면 막는다. 처음 받은 때부터 있던 것은 동결 목록에 있다.
 *   npm run design:kit          검사
 *   npm run design:kit -- prune 고친 만큼 동결 목록 줄이기
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertDesignGate, runDesignGate } from "./static-gate.mjs";

const options = {
  root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."),
  baselineFile: "src/design/kit-source-baseline.json",
  include: ["src/boardui", "src/sources"],
  kitSource: () => true,
  allowKitImport: () => true,
  replacements: {},
};

export const checkKitSources = () => assertDesignGate(options);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2] ?? "check";
  const result = mode === "check" ? checkKitSources() : runDesignGate({ ...options, mode });
  process.stdout.write(`키트 원본 검사 통과 — ${result.checked}개 파일, 동결 ${result.frozen}개\n`);
}
