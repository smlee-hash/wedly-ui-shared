"use client";

// 기본정보 「리포트」 칸 하단의 통합 리포트 생성 액션 바.
// 「리포트 최신 버전으로 재생성」과 「기업인증 리포트 생성」을 한 줄의 짝 버튼으로 묶고,
// 오늘 남은 횟수·기록 보기는 버튼 아래 보조 줄로 정돈해 두 버튼 사이에 링크가 끼지 않게 한다.

import type { UnifiedDetailAdapter } from "./adapter-types";
import { CertReportActionButton, CertReportFeedback, useCertReport } from "./CertReportButton";
import { ReportRegenActionButton, ReportRegenFeedback, ReportRegenMeta, useReportRegenerate } from "./ReportRegenerateControl";

export default function ReportActionsPanel({
  row,
  reportRegenerate,
  certReport,
  onSaved,
}: {
  row: Record<string, unknown>;
  reportRegenerate?: UnifiedDetailAdapter["reportRegenerate"];
  certReport?: UnifiedDetailAdapter["certReport"];
  onSaved?: () => void;
}) {
  const regen = useReportRegenerate({ row, adapter: reportRegenerate, onSaved });
  const cert = useCertReport({ row, adapter: certReport, onSaved });

  if (!regen && !cert) return null;

  return (
    <div className="mt-2 rounded-xl border border-wedly-bd/60 bg-wedly-bg-gray/40 px-3 py-2.5 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {regen && <ReportRegenActionButton state={regen} />}
        {cert && <CertReportActionButton state={cert} />}
        {cert?.certOnly && <CertReportActionButton state={cert} edition="cert-only" />}
      </div>
      {regen && <ReportRegenMeta state={regen} />}
      {regen && <ReportRegenFeedback state={regen} />}
      {cert && <CertReportFeedback state={cert} />}
    </div>
  );
}
