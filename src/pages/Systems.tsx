import { useState } from "react";
import type { FormEvent } from "react";

import {
  anchorExpiryText,
  anchorKindLabel,
  anchorPullProblem,
  anchorSourceLabel,
  anchorStatus,
} from "../anchors";
import {
  createPeer,
  deletePeer,
  getTrustAnchor,
  mintOnboardingLink,
  pullPeerTrustAnchors,
  setPeerEndpoint,
  setTrustAnchorEnabled,
} from "../api";
import type {
  Credential,
  OnboardingLink,
  OnboardingPeer,
  OnboardingState,
  TrustAnchor,
  TrustAnchorsView,
} from "../api";
import { ConfirmDialog } from "../ConfirmDialog";
import { t } from "../i18n";
import { copyText, describe, formatTime, ticketFromPath } from "../ui";

interface Props {
  boarding: OnboardingState | null;
  error: string | null;
  /** 已发放凭据：删除确认里要说清"它还有 N 条没吊销"。 */
  credentials: Credential[];
  /** 信任证书（系统上报的公钥）：按系统名挂到对应那一行。 */
  trustAnchors: TrustAnchorsView | null;
  anchorsError: string | null;
  onReload: () => void;
  onReloadAnchors: () => void | Promise<void>;
  /** 去「访问凭证」页（接好之后紧接着要发凭证）。 */
  onGoCredentials: () => void;
}

interface FormState {
  name: string;
}

const EMPTY_FORM: FormState = { name: "" };

function healthOf(peer: OnboardingPeer): { label: string; className: string } {
  // 没有收数地址就不是“未探测”，而是一个**不会自愈的错误**：探针会直接跳过它，
  // 凭据签发了也送不达。所以用红色说出来，不能和“刚建好、等第一次心跳”混在一起。
  if (peer.health === "no_endpoint" || !peer.endpoint) {
    return { label: t("缺收数地址", "No endpoint"), className: "state revoked" };
  }
  if (peer.health === "up") return { label: t("可联通", "Reachable"), className: "state active" };
  if (peer.health === "down") return { label: t("不通", "Unreachable"), className: "state revoked" };
  return { label: t("未探测", "Not probed"), className: "state expired" };
}

/**
 * 认证系统：谁可以来校验 cred 签发的凭据。
 *
 * 一个系统 = 注册表里的一条（`state/peers.json`）。名称就是创建凭证时要选的「受众」，
 * 也是签发证书时写进 SAN 的那个名字。
 *
 * 「可联通」是心跳探出来的：cred 用自己的客户端证书按周期去敲 `probe_url`。
 * 只有能握手，推送才有意义 —— 证书过期、链不对、时间偏都会在这里先暴露。
 */
export default function Systems({
  boarding,
  error,
  credentials,
  trustAnchors,
  anchorsError,
  onReload,
  onReloadAnchors,
  onGoCredentials,
}: Props) {
  const [link, setLink] = useState<OnboardingLink | null>(null);
  const [minting, setMinting] = useState<string | null>(null);
  const [copied, setCopied] = useState<"" | "ticket">("");
  const [localError, setLocalError] = useState<string | null>(null);

  /** 展开了公钥列表的系统名；`null` = 都收起。 */
  const [expandedKeys, setExpandedKeys] = useState<string | null>(null);
  /** 展开了 PEM 的锚 id；同一时刻只开一份，免得页面被长 PEM 埋掉。 */
  const [openPem, setOpenPem] = useState<string | null>(null);
  const [pemById, setPemById] = useState<Record<string, string>>({});
  const [pemLoading, setPemLoading] = useState<string | null>(null);
  const [pemError, setPemError] = useState<Record<string, string>>({});
  const [anchorBusy, setAnchorBusy] = useState<string | null>(null);
  const [anchorError, setAnchorError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  /** 正在手动拉取公钥的系统名；`null` = 没在拉。 */
  const [pulling, setPulling] = useState<string | null>(null);
  const [pullNotice, setPullNotice] = useState<string | null>(null);

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  /** 正在编辑收数地址的系统名；`""` = 没在编辑。 */
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  /** 待删除的系统（非 null 就弹二次确认框）。 */
  const [pendingDelete, setPendingDelete] = useState<OnboardingPeer | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function mint(peer: string) {
    setMinting(peer);
    setCopied("");
    try {
      setLink(await mintOnboardingLink(peer));
      setLocalError(null);
    } catch (err) {
      setLocalError(describe(err));
    } finally {
      setMinting(null);
    }
  }

  /** 自注册只要这串券 —— 这是新流程的主路径。 */
  async function copyTicket() {
    if (!link) return;
    setCopied((await copyText(linkTicket)) ? "ticket" : "");
  }

  /** 已签发的这个系统在列表里的那条记录。 */
  const linkPeer = link
    ? (boarding?.peers.find((peer) => peer.name === link.peer) ?? null)
    : null;

  /** 要签命令的这个系统**没有收数地址**（被撤销了）：接入会被拒，要提前说。 */
  const linkNeedsAddress = Boolean(link) && linkPeer !== null && !linkPeer.endpoint;

  /** 券：cred 0.7+ 直接给；旧版从 `/enroll/{券}/join.sh` 里取（见 `ticketFromPath`）。 */
  const linkTicket = link ? (link.ticket ?? ticketFromPath(link.path)) : "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    try {
      // 只发名称：收数地址不再在新建时问（后端一直允许不填）。
      // 自注册（cred-peer 初始化）会带着它自己的地址进来；手工接入的系统建完后
      // 在「已接入」列表里点那一行补地址即可（改完下一轮心跳生效）。
      const created = await createPeer({ name: form.name.trim() });
      setForm(EMPTY_FORM);
      setLocalError(null);
      onReload();
      // 建完直接给接入令牌（券），省一次点击。
      await mint(created.name);
    } catch (err) {
      setLocalError(describe(err));
    } finally {
      setSubmitting(false);
    }
  }

  function startEdit(peer: OnboardingPeer) {
    setEditing(peer.name);
    setDraft(peer.endpoint ?? "");
    setLocalError(null);
  }

  async function saveEndpoint(peer: string) {
    setSaving(true);
    try {
      await setPeerEndpoint(peer, draft.trim() || null);
      setEditing(null);
      setLocalError(null);
      onReload();
    } catch (err) {
      setLocalError(describe(err));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deletePeer(pendingDelete.name);
      // 接入面板正开着这个系统：一起收掉，否则会指着一个不存在的系统。
      if (link?.peer === pendingDelete.name) setLink(null);
      if (editing === pendingDelete.name) setEditing(null);
      setPendingDelete(null);
      setLocalError(null);
      onReload();
    } catch (err) {
      setLocalError(describe(err));
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  }

  function toggleKeys(peerName: string) {
    setAnchorError(null);
    setExpandedKeys((current) => (current === peerName ? null : peerName));
  }

  async function togglePem(anchor: TrustAnchor) {
    if (openPem === anchor.id) {
      setOpenPem(null);
      return;
    }
    setOpenPem(anchor.id);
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

  async function toggleAnchorEnabled(anchor: TrustAnchor) {
    setAnchorBusy(anchor.id);
    setAnchorError(null);
    try {
      await setTrustAnchorEnabled(anchor.id, !anchor.enabled);
      await onReloadAnchors();
    } catch (err) {
      setAnchorError(describe(err));
    } finally {
      setAnchorBusy(null);
    }
  }

  async function copyKeyPem(anchor: TrustAnchor, pem: string) {
    if (!(await copyText(pem))) return;
    setCopiedKey(anchor.id);
    window.setTimeout(() => setCopiedKey((current) => (current === anchor.id ? null : current)), 1500);
  }

  async function pullAnchors(peerName: string) {
    setPulling(peerName);
    setAnchorError(null);
    setPullNotice(null);
    try {
      const result = await pullPeerTrustAnchors(peerName);
      setPullNotice(
        result.created > 0
          ? t(
              "已从 {peer} 拉取证书：{n} 张（新增 {added} 张候选，需启用）。",
              "Pulled certificates from {peer}: {n} (with {added} new candidate(s) needing approval).",
              { peer: peerName, n: result.anchors, added: result.created },
            )
          : t(
              "已从 {peer} 拉取证书：{n} 张（无变化）。",
              "Pulled certificates from {peer}: {n} (no changes).",
              { peer: peerName, n: result.anchors },
            ),
      );
      await Promise.all([onReloadAnchors(), Promise.resolve(onReload())]);
    } catch (err) {
      setAnchorError(describe(err));
    } finally {
      setPulling(null);
    }
  }

  const shown = localError ?? error;
  const peers = boarding?.peers ?? [];
  /** 待删除的系统还有几条凭据（确认框里要说清：删除不吊销它们）。 */
  const pendingIssued = pendingDelete
    ? credentials.filter((item) => item.audience === pendingDelete.name).length
    : 0;

  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h2>{t("新建认证系统", "New auth system")}</h2>
        </div>

        {boarding && !boarding.enabled && (
          <p className="warn">
            {t("本部署缺少签发 CA 或客户端 CA（", "This deployment is missing the signing or client CA (")}
            <span className="mono">[onboarding]</span>{t("），新建会失败。先跑一次 ", "), so creating will fail. Run ")}
            <span className="mono">gops sys localize</span>{t("。", " first.")}
          </p>
        )}

        <form onSubmit={(event) => void submit(event)}>
          <div className="sentence-row">
            <span className="sentence-word">{t("名称", "Name")}</span>
            <input
              required
              className="sentence-input"
              value={form.name}
              placeholder="wist-ingest"
              pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?"
              title={t(
                "小写字母、数字、连字符；不能以连字符开头或结尾",
                "Lowercase letters, digits and hyphens; must not start or end with a hyphen",
              )}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
            <button type="submit" disabled={submitting}>
              {submitting ? t("创建中…", "Creating…") : t("创建并生成接入令牌", "Create and issue token")}
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>{t("已接入", "Enrolled")}</h2>
          </div>
          <div className="head-actions">
            <span className="muted small">{t("{n} 个", "{n}", { n: peers.length })}</span>
            <button type="button" className="ghost" onClick={onGoCredentials}>
              {t("去签发凭证 →", "Issue a credential →")}
            </button>
          </div>
        </div>

        {shown && <div className="banner error">{shown}</div>}
        {anchorsError && <div className="banner error">{anchorsError}</div>}
        {anchorError && <div className="banner error">{anchorError}</div>}
        {pullNotice && <div className="banner link">{pullNotice}</div>}

        {boarding && !boarding.push_enabled && (
          <p className="warn">
            {t("没有配置 ", "No ")}<span className="mono">[push]</span>{t("：凭据不会被推送，也没有心跳。", " configured: credentials are not pushed and there is no heartbeat.")}
          </p>
        )}

        {peers.length === 0 ? (
          <p className="muted empty">{t("还没有认证系统。上面建一个。", "No auth systems yet. Create one above.")}</p>
        ) : (
          <ul className="peer-list">
            {peers.map((peer) => {
              const health = healthOf(peer);
              const isEditing = editing === peer.name;
              const peerAnchors = (trustAnchors?.anchors ?? []).filter(
                (anchor) => anchor.service.toLowerCase() === peer.name.toLowerCase(),
              );
              const keysOpen = expandedKeys === peer.name;
              const pullProblem = peer.trust_anchors
                ? anchorPullProblem(peer.trust_anchors)
                : null;
              return (
                <li className="peer-row" key={peer.name}>
                  <div className="peer-id">
                    <span className="peer-name mono">{peer.name}</span>
                    <span className="peer-host mono muted">
                      {peer.host ?? t("主机名未上报", "No hostname reported")}
                    </span>
                  </div>

                  <div className="peer-state">
                    <span className={health.className}>{health.label}</span>
                    {peer.latency_ms !== null && (
                      <span className="muted small">{peer.latency_ms}ms</span>
                    )}
                  </div>

                  <div className="peer-target">
                    {isEditing ? (
                      <div className="inline-edit">
                        <input
                          autoFocus
                          value={draft}
                          placeholder={t(
                            "https://host:port/path（留空 = 手工分发）",
                            "https://host:port/path (empty = hand out manually)",
                          )}
                          onChange={(event) => setDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") void saveEndpoint(peer.name);
                            if (event.key === "Escape") setEditing(null);
                          }}
                        />
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void saveEndpoint(peer.name)}
                        >
                          {saving ? t("保存中…", "Saving…") : t("保存", "Save")}
                        </button>
                        <button type="button" className="ghost" onClick={() => setEditing(null)}>
                          {t("取消", "Cancel")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="linklike peer-endpoint"
                        title={peer.endpoint ?? t("点击设置收数地址", "Click to set the endpoint")}
                        onClick={() => startEdit(peer)}
                      >
                        {peer.endpoint ? (
                          <span className="mono">{peer.endpoint}</span>
                        ) : (
                          <span className="muted">
                            {t(
                              "缺收数地址 — 点击补上（不补就永远收不到推送）",
                              "No endpoint — click to add one (without it nothing is ever pushed)",
                            )}
                          </span>
                        )}
                      </button>
                    )}
                    <span className="peer-roles mono muted">
                      {peer.roles.length > 0
                        ? peer.roles.join(" · ")
                        : t("角色未登记 — 接入时带 --roles", "No roles registered — pass --roles when enrolling")}
                    </span>
                    <div className="peer-keys-line">
                      {pullProblem && (
                        <span
                          className="muted small peer-pull-error"
                          title={pullProblem.detail ?? undefined}
                        >
                          {pullProblem.text}
                        </span>
                      )}
                      {peer.trust_anchors &&
                        peer.trust_anchors.last_success_at !== null &&
                        !peer.trust_anchors.last_error && (
                          <span className="muted small">
                            {t("上次拉取 ", "Last pulled ")}
                            {formatTime(peer.trust_anchors.last_success_at)} ·{" "}
                            {t("{n} 张", "{n} cert(s)", { n: peer.trust_anchors.anchors })}
                          </span>
                        )}
                      {trustAnchors === null ? (
                        <span className="muted small">{t("证书加载中…", "Loading certificates…")}</span>
                      ) : peerAnchors.length === 0 ? (
                        <span className="muted small">{t("未上传证书", "No certificate uploaded")}</span>
                      ) : (
                        <button
                          type="button"
                          className="linklike peer-keys-toggle"
                          onClick={() => toggleKeys(peer.name)}
                        >
                          {keysOpen
                            ? t("收起证书（{n} 张）", "Hide certificates ({n})", { n: peerAnchors.length })
                            : t("查看证书（{n} 张）", "Show certificates ({n})", { n: peerAnchors.length })}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="peer-actions">
                    <button
                      type="button"
                      className="ghost"
                      disabled={pulling !== null || !peer.endpoint}
                      title={
                        peer.endpoint
                          ? t(
                              "让 cred 主动向这个系统拉取信任证书",
                              "Ask cred to pull trusted certificates from this system now",
                            )
                          : t("缺收数地址，无法拉取", "No endpoint: cannot pull")
                      }
                      onClick={() => void pullAnchors(peer.name)}
                    >
                      {pulling === peer.name
                        ? t("拉取中…", "Pulling…")
                        : t("立即拉取证书", "Pull certificates")}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      disabled={minting !== null}
                      onClick={() => void mint(peer.name)}
                    >
                      {minting === peer.name
                        ? t("生成中…", "Issuing…")
                        : t("接入令牌", "Onboarding token")}
                    </button>
                    <button
                      type="button"
                      className="danger"
                      title={t("从注册表里删除这套认证系统", "Remove this auth system from the registry")}
                      onClick={() => setPendingDelete(peer)}
                    >
                      {t("删除", "Delete")}
                    </button>
                  </div>

                  {peer.last_error && !isEditing && (
                    <p className="peer-error" title={peer.last_error}>
                      {peer.last_error}
                    </p>
                  )}

                  {keysOpen && peerAnchors.length > 0 && (
                    <div className="peer-keys-panel">
                      {peerAnchors.map((anchor) => {
                        const status = anchorStatus(anchor);
                        const pemVisible = openPem === anchor.id;
                        const pem = pemById[anchor.id];
                        return (
                          <div className="peer-key" key={anchor.id}>
                            <div className="peer-key-head">
                              <span className="mono peer-key-id">{anchor.id}</span>
                              <span className={status.className}>{status.label}</span>
                              <span className="muted small">
                                {anchorKindLabel(anchor.kind)} · {anchorSourceLabel(anchor.source)} ·{" "}
                                {anchor.updated_by || "—"}
                              </span>
                              <span className="muted small">{anchorExpiryText(anchor)}</span>
                              <div className="peer-key-actions">
                                <button
                                  type="button"
                                  className="ghost"
                                  onClick={() => void togglePem(anchor)}
                                >
                                  {pemVisible
                                    ? t("收起证书", "Hide cert")
                                    : t("展开证书", "Show cert")}
                                </button>
                                <button
                                  type="button"
                                  className={anchor.enabled ? "ghost" : undefined}
                                  disabled={anchorBusy === anchor.id}
                                  onClick={() => void toggleAnchorEnabled(anchor)}
                                >
                                  {anchorBusy === anchor.id
                                    ? t("保存中…", "Saving…")
                                    : anchor.enabled
                                      ? t("停用", "Disable")
                                      : t("启用", "Enable")}
                                </button>
                              </div>
                            </div>
                            <div className="muted small mono peer-key-fp" title={anchor.sha256}>
                              sha256 {anchor.sha256}
                            </div>
                            {pemVisible && (
                              <div className="peer-key-pem">
                                {pemLoading === anchor.id ? (
                                  <span className="muted small">
                                    {t("加载证书中…", "Loading cert…")}
                                  </span>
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
                                        onClick={() => void copyKeyPem(anchor, pem)}
                                      >
                                        {copiedKey === anchor.id
                                          ? t("已复制", "Copied")
                                          : t("复制 PEM", "Copy PEM")}
                                      </button>
                                    </div>
                                    <pre className="anchor-pem">{pem}</pre>
                                  </>
                                ) : (
                                  <span className="muted small">
                                    {t("该证书没有 PEM。", "No PEM on this certificate.")}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {link && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>{t("接入 · {name}", "Onboarding · {name}", { name: link.peer })}</h2>
            </div>
            <button type="button" className="ghost" onClick={() => setLink(null)}>
              {t("收起", "Hide")}
            </button>
          </div>
          <p className="warn">
            {t("一次性令牌，", "One-time token, valid for ")}{Math.round(link.expires_in / 60)}{t(
              " 分钟内有效，",
              " minutes; ",
            )}<strong>{t("登记时作废", "void once used")}</strong>{t(
              "。私钥不出对方机器：它只交 CSR，证书按 CSR 签出。",
              ". The private key never leaves that machine: it submits a CSR and the certificate is signed from it.",
            )}
          </p>
          {linkNeedsAddress && (
            <p className="warn">
              {t("这个系统", "This system has ")}<strong>{t("没有收数地址", "no endpoint")}</strong>{t(
                "（被撤销了）：登记会被拒 —— 推不了、探不了的系统不允许接入。先在上面列表里把地址补上再过。",
                " (it was cleared): enrolment is refused — a system that cannot be pushed to or probed is not allowed in. Add the endpoint in the list above first.",
              )}
            </p>
          )}

          <div className="ticket-box">
            <p className="muted small">
              {t("在对方机器的初始化页（", "On that machine's init page (")}<span className="mono">/__init</span>{t(
                "）里填这串令牌 —— 它自己生成密钥、自己登记，之后收数监听自己起来。",
                ") enter this token — it generates its own key, enrols itself, and starts its receiver.",
              )}
            </p>
            <div className="token-actions">
              <code className="secret">{linkTicket}</code>
              <button type="button" onClick={() => void copyTicket()}>
                {copied === "ticket" ? t("已复制", "Copied") : t("复制", "Copy")}
              </button>
            </div>
            <p className="muted small">
              {t(
                "这串东西就是接入授权本身（等同于一次性口令）：发完就别留在聊天记录里。",
                "This string *is* the enrolment authorisation (a one-time password): hand it over, don't leave it in chat history.",
              )}
            </p>
          </div>
        </section>
      )}
      <ConfirmDialog
        open={pendingDelete !== null}
        title={t("删除认证系统 {name}？", "Delete auth system {name}?", {
          name: pendingDelete?.name ?? "",
        })}
        requireText={pendingDelete?.name}
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void confirmDelete()}
      >
        <p>
          {t(
            "它会从「已接入」名单里消失：cred 不再往它推送、不再探活，也不能再给它签发新凭据（受众列表里就没有它了）。",
            "It disappears from the enrolled list: cred stops pushing to it and probing it, and you can no longer issue credentials for it.",
          )}
        </p>
        {pendingIssued > 0 ? (
          <p className="warn">
            {t("它已经签发过 ", "It has already issued ")}<strong>{pendingIssued}</strong>{t(
              " 条凭据，这些凭据不会跟着吊销 —— 要停用请先去「访问凭证」里逐条撤销。",
              " credential(s); they are not revoked with it — revoke them one by one under Credentials first.",
            )}
          </p>
        ) : (
          <p className="muted small">{t("它还没有签发过凭据。", "It has not issued any credentials yet.")}</p>
        )}
        <p className="muted small">
          {t("如果它是部署栈里的系统（", "If it comes from the deployment stack (")}<span className="mono">identity/cred/onboarding/</span>{t(
            "），删掉后重启也不会再导入回来；要恢复得在栈里重新 localize，或直接再建一个同名系统。",
            "), a restart will not bring it back; re-localize the stack or create a system with the same name.",
          )}
        </p>
      </ConfirmDialog>
    </>
  );
}
