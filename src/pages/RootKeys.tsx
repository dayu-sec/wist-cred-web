import { useEffect, useState } from "react";

import { addIssuerRoot, rotateIssuerRoot } from "../api";
import type { IssuerKeysView, RootRotationRecord } from "../api";
import { ConfirmDialog } from "../ConfirmDialog";
import { t } from "../i18n";
import { describe, copyText, formatTime } from "../ui";

interface Props {
  view: IssuerKeysView | null;
  loading: boolean;
  error: string | null;
  /** `quiet=true` 时不动 loading（后台轮询用）；返回 Promise 以便 await 刷新。 */
  onReload: (quiet?: boolean) => void | Promise<void>;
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



/** 一行可复制的命令框：复制就完事，不用手敲。 */
function CopyLine({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="root-cmd">
      <code>{text}</code>
      <button
        type="button"
        className="ghost"
        onClick={() => {
          void copyText(text).then((ok) => {
            if (!ok) return;
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? t("已复制", "Copied") : t("复制", "Copy")}
      </button>
    </div>
  );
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

  const [adding, setAdding] = useState(false);
  const [starting, setStarting] = useState(false);
  const [waitingRotation, setWaitingRotation] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const running = Boolean(view?.root_rotation_running);
  const busy = adding || starting || running || waitingRotation || loading;

  // 后台轮换在跑时轮询状态（quiet：不闪 loading）；跑完后自动停止。
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => void onReload(true), 2000);
    return () => window.clearInterval(timer);
  }, [running, onReload]);

  // 本次手动轮转从 running 变成不 running：给个结束提示（失败原因由上方 error 条展示）。
  useEffect(() => {
    if (!waitingRotation || !view || view.root_rotation_running) return;
    setWaitingRotation(false);
    if (view.root_rotation_last_error) {
      // 失败：把“已开始…”的提示清掉，别让它和红色错误条同时挂着。
      setNotice(null);
    } else {
      setNotice(
        t(
          "手动轮转已完成：已收缩到新 root（详见轮转记录）。",
          "Manual rotation finished: old roots retired (see rotation history).",
        ),
      );
    }
  }, [waitingRotation, view]);

  async function addRoot() {
    setAdding(true);
    setNotice(null);
    setActionError(null);
    try {
      const result = await addIssuerRoot();
      setNotice(
        result.added
          ? t(
              "已增加新 root：{kid}（generation {n}）。旧 root 仍在，需要时再点「手动轮转」收缩。",
              "Added root {kid} (generation {n}). The old root is still active; use “Rotate now” when you want to shrink.",
              { kid: result.kid, n: result.generation },
            )
          : t("已有待确认的新 root：{kid}（generation {n}）。", "A new root is already pending: {kid} (generation {n}).", {
              kid: result.kid,
              n: result.generation,
            }),
      );
      onReload();
    } catch (err) {
      setActionError(describe(err));
    } finally {
      setAdding(false);
    }
  }

  async function rotateRoot() {
    setConfirmRotate(false);
    setStarting(true);
    setNotice(null);
    setActionError(null);
    try {
      await rotateIssuerRoot();
      // 先等首次刷新拉回后台状态，再标记 waitingRotation：否则 effect 会看到旧 view
      // （running=false）而误判为“已完成”。
      await onReload();
      setWaitingRotation(true);
      setNotice(
        t(
          "已开始手动轮转（后台执行）：等待依赖 keyset 的认证系统确认…",
          "Manual rotation started in the background: waiting for keyset-consuming auth systems to acknowledge…",
        ),
      );
    } catch (err) {
      setActionError(describe(err));
      void onReload();
    } finally {
      setStarting(false);
    }
  }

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
            {hasKeyService && (
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={() => void addRoot()}
              >
                {adding ? t("增加中…", "Adding…") : t("增加 root 公钥", "Add root key")}
              </button>
            )}
            {hasKeyService && (
              <button
                type="button"
                className="ghost"
                disabled={busy}
                onClick={() => setConfirmRotate(true)}
              >
                {starting
                  ? t("启动中…", "Starting…")
                  : running || waitingRotation
                    ? t("轮转中…", "Rotating…")
                    : t("手动轮转", "Rotate now")}
              </button>
            )}
            <button type="button" className="ghost" disabled={loading} onClick={() => onReload()}>
              {loading ? t("刷新中…", "Refreshing…") : t("刷新", "Refresh")}
            </button>
          </div>
        </div>

        {error && <div className="banner error">{error}</div>}
        {actionError && <div className="banner error">{actionError}</div>}
        {notice && <div className="banner link">{notice}</div>}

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
                <dt>{t("当前阶段", "Phase")}</dt>
                <dd>{phaseLabel(view?.root_rotation_phase)}</dd>
              </div>
              <div className="root-stat">
                <dt>{t("当前 roots", "Active roots")}</dt>
                <dd className="mono root-kids">
                  {view?.root_kids && view.root_kids.length > 0
                    ? view.root_kids.map((kid) => (
                        <span className="root-kid" key={kid}>
                          {kid}
                        </span>
                      ))
                    : "—"}
                </dd>
              </div>
              <div className="root-stat">
                <dt>{t("待确认新 root", "Pending new root")}</dt>
                <dd className="mono">{view?.root_rotation_pending ?? "—"}</dd>
              </div>
              <div className="root-stat">
                <dt>{t("自动轮换", "Auto rotation")}</dt>
                <dd>
                  {intervalDays > 0
                    ? t("每 {n} 天", "Every {n} days", { n: intervalDays })
                    : t("已关闭", "Disabled")}
                </dd>
              </div>
              <div className="root-stat">
                <dt>{t("上次轮转", "Last rotated")}</dt>
                <dd>{formatOptionalTime(view?.last_root_rotated_at)}</dd>
              </div>
              <div className="root-stat">
                <dt>{t("下次轮转", "Next rotation")}</dt>
                <dd>{formatOptionalTime(view?.next_root_rotation_at)}</dd>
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

            {/* 操作入口在右上的按钮；这里把命令行方式也写清楚（带可复制代码框）。 */}
            <details className="ticket-box root-help">
              <summary className="muted small">
                {t("怎么增加 root 公钥（轮换）", "How to add a root public key (rotate)")}
              </summary>
              <div className="root-help-body">
                <p className="muted small">
                  {t(
                    "增加 root 公钥（不需要认证系统配合；旧 root 仍在，不删任何东西）——在栈目录运行：",
                    "Add a root public key (no peer action needed; old roots stay) — run from the stack root:",
                  )}
                </p>
                <CopyLine text="./scripts/rotate-issuer-root.sh" />
                <p className="muted small">
                  {t("等价于 ", "Equivalent to ")}
                  <span className="mono">POST /api/v1/issuer-keys/roots</span>
                  {t(
                    "：生成新 root，旧/新双签 keyset，并把新公钥写进 roots 元数据。",
                    ": creates a new root, dual-signs the keyset with old and new roots, and adds the new public key to the roots metadata.",
                  )}
                </p>
                <p className="muted small">
                  {t(
                    "收缩（移除旧 root；需要依赖 keyset 的认证系统确认）——在栈目录运行：",
                    "Shrink (retire old roots; needs keyset-consuming auth systems to acknowledge) — run from the stack root:",
                  )}
                </p>
                <CopyLine text="./scripts/rotate-issuer-root.sh --finalize" />
                <p className="muted small">
                  {t("等价于 ", "Equivalent to ")}
                  <span className="mono">POST /api/v1/issuer-keys/rotate-root</span>
                  {t(
                    "：先把新 root 加上，再等依赖 keyset 的认证系统确认新 generation 后收缩到只信新 root；有认证系统不可达或未确认时返回 409，保留双 root 的 pending（安全），重试同一命令从断点继续。",
                    ": adds the new root first, waits for keyset-consuming auth systems to acknowledge the new generation, then shrinks to the new root only. If a peer is unreachable or has not acknowledged it returns 409 and keeps both roots pending (safe); rerun the same command to resume.",
                  )}
                </p>
                <p className="muted small">
                  {t("自动轮换（到期先加 root，再等确认后收缩）：在 ", "Automatic rotation (adds a root when due, then shrinks after acknowledgement): in ")}
                  <span className="mono">{t("values/<系统>/sys_value.yml", "values/<system>/sys_value.yml")}</span>
                  {t(" 设 ", " set ")}
                  <span className="mono">CRED_ISSUER_ROOT_ROTATE_DAYS: '90'</span>
                  {t("，然后在栈目录执行：", ", then run from the stack root:")}
                </p>
                <CopyLine text={"gops sys localize\ngops run start"} />
                <p className="muted small">
                  {t(
                    "下发：新 root 公钥随 keyset 的 roots 元数据 / trust bundle 下发；手工接入的验证方从上面「查看当前 root 公钥」复制（每行 alg:hex）并加入自己的信任证书。",
                    "Delivery: the new root public key ships in the keyset roots metadata / trust bundle; manually enrolled verifiers copy it from “Show current root public keys” above (one alg:hex line each) and add it to their trusted certificates.",
                  )}
                </p>
              </div>
            </details>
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

      <ConfirmDialog
        open={confirmRotate}
        title={t("手动轮转 issuer root？", "Rotate the issuer root now?")}
        confirmLabel={t("开始轮转", "Rotate")}
        busy={starting}
        onCancel={() => setConfirmRotate(false)}
        onConfirm={() => void rotateRoot()}
      >
        <p>
          {t(
            "会在后台启动轮转任务（立即返回，页面自动刷新进度）：先确保新 root 已加（双签 keyset），再等依赖 keyset 的认证系统确认新 generation，然后收缩到只信新 root——旧 root 会被移除。",
            "Starts a background rotation (returns immediately; the page polls progress): ensures a new root is added (dual-signed keyset), waits for keyset-consuming auth systems to acknowledge the new generation, then shrinks to the new root only — old roots are removed.",
          )}
        </p>
        {view?.root_rotation_pending ? (
          <p className="warn">
            {t("当前已有待确认的新 root：", "A new root is already pending: ")}
            <span className="mono">{view.root_rotation_pending}</span>
            {t("（继续会复用这一把）。", " (it will be reused).")}
          </p>
        ) : null}
        <p className="muted small">
          {t(
            "有认证系统不可达或尚未确认时会返回冲突，并保留双 root 的 pending（安全），可以稍后重试。",
            "If an auth system is unreachable or has not acknowledged, it returns a conflict and keeps both roots pending (safe); retry later.",
          )}
        </p>
      </ConfirmDialog>
    </>
  );
}
