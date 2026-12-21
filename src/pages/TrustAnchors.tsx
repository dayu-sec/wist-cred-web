import { Fragment, useState } from "react";

import {
  anchorKindLabel,
  anchorScopeText,
  anchorSourceLabel,
  anchorStatus,
  formatAnchorIso,
} from "../anchors";
import { getTrustAnchor, pullPeerTrustAnchors, setTrustAnchorEnabled } from "../api";
import type { OnboardingPeer, TrustAnchor, TrustAnchorsView } from "../api";
import { t } from "../i18n";
import { copyText, describe } from "../ui";

interface Props {
  view: TrustAnchorsView | null;
  loading: boolean;
  error: string | null;
  onReload: (quiet?: boolean) => void | Promise<void>;
  /** 认证系统列表：用于「拉取证书」逐个手动触发。 */
  peers?: OnboardingPeer[];
  onReloadPeers?: () => void | Promise<void>;
}

/**
 * 信任证书：各认证系统上报 / cred 签发 / 管理员登记的证书公钥。
 *
 * 数据来自 `GET /api/v1/trust-anchors`（默认摘要，不含 PEM；展开某一行时
 * 再用 `GET /api/v1/trust-anchors/{id}` 取该条的 PEM）。系统上报的锚一律先落
 * 候选 `enabled=false`，管理员在这里确认后启用才进入 trust bundle。
 */
export default function TrustAnchors({
  view,
  loading,
  error,
  onReload,
  peers = [],
  onReloadPeers,
}: Props) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [pemById, setPemById] = useState<Record<string, string>>({});
  const [pemLoading, setPemLoading] = useState<string | null>(null);
  const [pemError, setPemError] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const [pullNotice, setPullNotice] = useState<string | null>(null);

  const pullTargets = peers.filter((peer) => Boolean(peer.endpoint));

  const anchors = [...(view?.anchors ?? [])].sort((left, right) =>
    left.service === right.service
      ? left.id.localeCompare(right.id)
      : left.service.localeCompare(right.service),
  );

  async function togglePem(anchor: TrustAnchor) {
    if (expanded === anchor.id) {
      setExpanded(null);
      return;
    }
    setExpanded(anchor.id);
    if (pemById[anchor.id]) return;
    setPemLoading(anchor.id);
    setPemError((prev) => {
      const next = { ...prev };
      delete next[anchor.id];
      return next;
    });
    try {
      const detail = await getTrustAnchor(anchor.id);
      setPemById((prev) => ({ ...prev, [anchor.id]: detail.pem ?? "" }));
    } catch (err) {
      setPemError((prev) => ({ ...prev, [anchor.id]: describe(err) }));
    } finally {
      setPemLoading((current) => (current === anchor.id ? null : current));
    }
  }

  async function toggleEnabled(anchor: TrustAnchor) {
    setBusyId(anchor.id);
    setActionError(null);
    try {
      await setTrustAnchorEnabled(anchor.id, !anchor.enabled);
      await onReload();
    } catch (err) {
      setActionError(describe(err));
    } finally {
      setBusyId(null);
    }
  }

  async function copyPem(anchor: TrustAnchor, pem: string) {
    if (!(await copyText(pem))) return;
    setCopiedId(anchor.id);
    window.setTimeout(() => setCopiedId((current) => (current === anchor.id ? null : current)), 1500);
  }

  async function pullAll() {
    if (pullTargets.length === 0 || pulling) return;
    setPulling(true);
    setActionError(null);
    setPullNotice(null);
    let systems = 0;
    let anchors = 0;
    let created = 0;
    const failures: string[] = [];
    try {
      for (const peer of pullTargets) {
        try {
          const result = await pullPeerTrustAnchors(peer.name);
          systems += 1;
          anchors += result.anchors;
          created += result.created;
        } catch (err) {
          failures.push(t("{peer}：{err}", "{peer}: {err}", {
            peer: peer.name,
            err: describe(err),
          }));
        }
      }
      if (systems > 0) {
        setPullNotice(
          created > 0
            ? t(
                "已从 {n} 个系统拉取证书：共 {anchors} 张（新增 {created} 张候选，需启用）。",
                "Pulled certificates from {n} system(s): {anchors} total ({created} new candidate(s) needing approval).",
                { n: systems, anchors, created },
              )
            : t(
                "已从 {n} 个系统拉取证书：共 {anchors} 张（无变化）。",
                "Pulled certificates from {n} system(s): {anchors} total (no changes).",
                { n: systems, anchors },
              ),
        );
      }
      if (failures.length > 0) {
        setActionError(failures.join(t("；", "; ")));
      }
    } finally {
      await Promise.all([Promise.resolve(onReload()), Promise.resolve(onReloadPeers?.())]).catch(
        () => {},
      );
      setPulling(false);
    }
  }

  const warnings = view?.warnings ?? [];

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>{t("信任证书", "Trusted certificates")}</h2>
            <p className="muted small">
              {t(
                "用于第三方系统通过 API 调用。",
                "Used by third-party systems when calling via API.",
              )}
            </p>
          </div>
          <div className="head-actions">
            <span className="muted small">
              {t("revision {n}", "revision {n}", { n: view?.revision ?? 0 })}
            </span>
            <button
              type="button"
              className="ghost"
              disabled={loading || pulling || pullTargets.length === 0}
              title={
                pullTargets.length === 0
                  ? t(
                      "没有带收数地址的认证系统可拉取",
                      "No auth system with an endpoint to pull from",
                    )
                  : t(
                      "主动向各认证系统拉取最新信任证书（也可在认证系统页逐个拉取）",
                      "Pull the latest trust certificates from every auth system (you can also pull one at a time under Auth systems)",
                    )
              }
              onClick={() => void pullAll()}
            >
              {pulling ? t("拉取中…", "Pulling…") : t("拉取证书", "Pull certificates")}
            </button>
            <button type="button" className="ghost" disabled={loading} onClick={() => onReload()}>
              {loading ? t("刷新中…", "Refreshing…") : t("刷新", "Refresh")}
            </button>
          </div>
        </div>

        {error && <div className="banner error">{error}</div>}
        {actionError && <div className="banner error">{actionError}</div>}
        {pullNotice && <div className="banner link">{pullNotice}</div>}
        {warnings.length > 0 && (
          <div className="banner error">{warnings.join(t("；", "; "))}</div>
        )}

        {loading && !view ? (
          <p className="muted empty">{t("加载中…", "Loading…")}</p>
        ) : anchors.length === 0 ? (
          <p className="muted empty">
            {t(
              "还没有信任证书。认证系统接入后会在这里出现它上报的证书（候选，需启用）。",
              "No trusted certificates yet. Enrolled auth systems will show the certificates they report here (as candidates needing approval).",
            )}
          </p>
        ) : (
          <table className="trust-anchors">
            <thead>
              <tr>
                <th>{t("系统", "System")}</th>
                <th>{t("证书", "Certificate")}</th>
                <th>{t("来源", "Source")}</th>
                <th>{t("作用域", "Scope")}</th>
                <th>{t("到期", "Expires")}</th>
                <th>{t("状态", "Status")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {anchors.map((anchor) => {
                const status = anchorStatus(anchor);
                const isOpen = expanded === anchor.id;
                const pem = pemById[anchor.id];
                return (
                  <Fragment key={anchor.id}>
                    <tr>
                      <td>
                        <div className="mono anchor-service" title={anchor.service || undefined}>
                          {anchor.service || "—"}
                        </div>
                        <div className="muted small">{anchorKindLabel(anchor.kind)}</div>
                      </td>
                      <td>
                        <div className="mono anchor-id" title={anchor.id}>
                          {anchor.id}
                        </div>
                        <div className="muted small anchor-subject" title={anchor.subject}>
                          {anchor.subject}
                        </div>
                        <div
                          className="muted small mono anchor-fingerprint"
                          title={anchor.sha256}
                        >
                          sha256 {anchor.sha256.slice(0, 16)}…
                        </div>
                      </td>
                      <td>
                        <div>{anchorSourceLabel(anchor.source)}</div>
                        <div className="muted small mono">{anchor.updated_by || "—"}</div>
                      </td>
                      <td className="mono small">{anchorScopeText(anchor)}</td>
                      <td className="anchor-expiry">
                        <div className="mono small">{formatAnchorIso(anchor.not_after)}</div>
                        {!anchor.expired && typeof anchor.days_until_expiry === "number" && (
                          <div className="muted small">
                            {t("剩余 {n} 天", "{n} days left", { n: anchor.days_until_expiry })}
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={status.className}>{status.label}</span>
                      </td>
                      <td className="right">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => void togglePem(anchor)}
                          >
                            {isOpen ? t("收起证书", "Hide cert") : t("查看证书", "Show cert")}
                          </button>
                          <button
                            type="button"
                            className={anchor.enabled ? "ghost" : undefined}
                            disabled={busyId === anchor.id}
                            title={
                              anchor.enabled
                                ? t(
                                    "停用后从下一次 trust bundle 移除",
                                    "Disabling removes it from the next trust bundle",
                                  )
                                : t(
                                    "启用后进入 trust bundle 下发给认证系统",
                                    "Enabling includes it in the trust bundle pushed to auth systems",
                                  )
                            }
                            onClick={() => void toggleEnabled(anchor)}
                          >
                            {busyId === anchor.id
                              ? t("保存中…", "Saving…")
                              : anchor.enabled
                                ? t("停用", "Disable")
                                : t("启用", "Enable")}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="anchor-pem-row">
                        <td colSpan={7}>
                          {pemLoading === anchor.id ? (
                            <span className="muted small">{t("加载证书中…", "Loading cert…")}</span>
                          ) : pemError[anchor.id] ? (
                            <span className="error-text">{pemError[anchor.id]}</span>
                          ) : pem ? (
                            <>
                              <div className="anchor-pem-head">
                                <span className="muted small">
                                  {t("证书 PEM", "Certificate PEM")}
                                </span>
                                <button
                                  type="button"
                                  className="ghost"
                                  onClick={() => void copyPem(anchor, pem)}
                                >
                                  {copiedId === anchor.id
                                    ? t("已复制", "Copied")
                                    : t("复制 PEM", "Copy PEM")}
                                </button>
                              </div>
                              <pre className="anchor-pem">{pem}</pre>
                            </>
                          ) : (
                            <span className="muted small">{t("该证书没有 PEM。", "No PEM on this certificate.")}</span>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
