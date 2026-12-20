import type { IssuerKeysView, RootRotationRecord } from "../api";
import { t } from "../i18n";
import { formatTime } from "../ui";

interface Props {
  view: IssuerKeysView | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
}

function formatOptionalTime(epoch: number | null | undefined): string {
  if (typeof epoch !== "number" || epoch <= 0) return "—";
  return formatTime(epoch);
}

function phaseLabel(phase: string | undefined): string {
  switch (phase) {
    case "preparing":
      return t("准备中（双签新 root）", "Preparing (dual-signing new root)");
    case "finalizing":
      return t("收尾中（等待验证方确认）", "Finalizing (waiting for verifiers)");
    case "idle":
    default:
      return t("空闲", "Idle");
  }
}

function statusLabel(status: string): { label: string; className: string } {
  if (status === "completed") {
    return { label: t("成功", "Completed"), className: "state active" };
  }
  return { label: t("失败", "Failed"), className: "state revoked" };
}

function triggerLabel(record: RootRotationRecord): string {
  const trigger = record.trigger === "scheduled" ? t("定时", "Scheduled") : t("手动", "Manual");
  if (record.operator) return `${trigger} · ${record.operator}`;
  return trigger;
}

function rootsCell(roots: string[] | undefined): string {
  if (!roots || roots.length === 0) return "—";
  return roots.join(", ");
}

/**
 * 根密钥：展示当前 issuer root 状态与轮转历史。
 *
 * 数据来自 `GET /api/v1/issuer-keys`（`root_rotations` 新的在前）。
 * 历史记录由 cred 写在 `signing_dir/root-rotations.json`，包含定时/手动触发与失败重试。
 */
export default function RootKeys({ view, loading, error, onReload }: Props) {
  const hasKeyService = Boolean(view && view.root_rotation_phase !== undefined);
  const records = view?.root_rotations ?? [];
  const intervalDays = view?.root_rotation_interval_days ?? 0;
  const rootPublicKeys = view?.root_public_keys ?? [];

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>{t("根密钥（issuer root）", "Issuer root keys")}</h2>
            <p className="muted small">
              {t(
                "root 签名 issuer keyset；自动轮换由 cred 内置定时任务驱动，失败会保留 pending 并续跑。",
                "Roots sign the issuer keyset. Automatic rotation is driven by cred's built-in scheduler; failures keep pending and resume.",
              )}
            </p>
          </div>
          <div className="head-actions">
            <span className="muted small">
              {t("keyset generation {n}", "keyset generation {n}", {
                n: view?.generation ?? 0,
              })}
            </span>
            <button type="button" className="ghost" disabled={loading} onClick={onReload}>
              {loading ? t("刷新中…", "Refreshing…") : t("刷新", "Refresh")}
            </button>
          </div>
        </div>

        {error && <div className="banner error">{error}</div>}

        {loading && !view ? (
          <p className="muted empty">{t("加载中…", "Loading…")}</p>
        ) : !hasKeyService ? (
          <p className="muted empty">
            {t(
              "本部署未启用 issuer keyset（未配置 signing_dir + issuer_root_key）。",
              "Issuer keyset is not enabled on this deployment (signing_dir + issuer_root_key are not configured).",
            )}
          </p>
        ) : (
          <>
            <dl className="root-summary">
              <div className="root-stat">
                <dt>{t("自动轮换", "Auto rotation")}</dt>
                <dd>
                  {intervalDays > 0
                    ? t("每 {n} 天", "Every {n} days", { n: intervalDays })
                    : t("已关闭", "Disabled")}
                </dd>
              </div>
              <div className="root-stat">
                <dt>{t("当前阶段", "Phase")}</dt>
                <dd>{phaseLabel(view?.root_rotation_phase)}</dd>
              </div>
              <div className="root-stat">
                <dt>{t("上次轮转", "Last rotated")}</dt>
                <dd>{formatOptionalTime(view?.last_root_rotated_at)}</dd>
              </div>
              <div className="root-stat">
                <dt>{t("下次轮转", "Next rotation")}</dt>
                <dd>{formatOptionalTime(view?.next_root_rotation_at)}</dd>
              </div>
              <div className="root-stat">
                <dt>{t("待确认新 root", "Pending new root")}</dt>
                <dd className="mono">{view?.root_rotation_pending ?? "—"}</dd>
              </div>
              <div className="root-stat">
                <dt>{t("当前 roots", "Active roots")}</dt>
                <dd className="mono">{rootsCell(view?.root_kids)}</dd>
              </div>
            </dl>

            {view?.root_rotation_last_error && (
              <div className="banner error">{view.root_rotation_last_error}</div>
            )}

            {rootPublicKeys.length > 0 && (
              <details className="ticket-box">
                <summary className="muted small">
                  {t("查看当前 root 公钥（{n} 把）", "Show current root public keys ({n})", {
                    n: rootPublicKeys.length,
                  })}
                </summary>
                <div className="root-public-keys">
                  {rootPublicKeys.map((line) => (
                    <code key={line}>{line}</code>
                  ))}
                </div>
              </details>
            )}
          </>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>{t("轮转记录", "Rotation history")}</h2>
            <p className="muted small">
              {t("新的在前；包含定时/手动触发、成功与失败。", "Newest first; includes scheduled/manual triggers, successes and failures.")}
            </p>
          </div>
          <span className="muted small">{t("{n} 条", "{n} records", { n: records.length })}</span>
        </div>

        {records.length === 0 ? (
          <p className="muted empty">
            {t("暂无 root 轮转记录。", "No root rotation records yet.")}
          </p>
        ) : (
          <table className="root-rotations">
            <thead>
              <tr>
                <th>{t("时间", "Time")}</th>
                <th>{t("状态", "Status")}</th>
                <th>{t("触发", "Trigger")}</th>
                <th>{t("新 root", "New root")}</th>
                <th>{t("generation", "Generation")}</th>
                <th>{t("移除的旧 root", "Removed roots")}</th>
                <th>{t("当前 roots", "Active roots")}</th>
                <th>{t("错误", "Error")}</th>
              </tr>
            </thead>
            <tbody>
              {records.map((record, index) => {
                const status = statusLabel(record.status);
                return (
                  <tr key={`${record.at}-${record.kid}-${index}`}>
                    <td className="mono">{formatTime(record.at)}</td>
                    <td>
                      <span className={status.className}>{status.label}</span>
                    </td>
                    <td>
                      <div>{triggerLabel(record)}</div>
                    </td>
                    <td className="mono">{record.kid || "—"}</td>
                    <td className="mono">{record.generation}</td>
                    <td className="mono">{rootsCell(record.removed_roots)}</td>
                    <td className="mono">{rootsCell(record.active_roots)}</td>
                    <td className="error-text" title={record.error ?? ""}>
                      {record.error ?? "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
