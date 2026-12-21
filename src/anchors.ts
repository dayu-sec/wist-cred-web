import type { TrustAnchor, TrustAnchorPullStatus } from "./api";
import { dateLocale, t } from "./i18n";

/** 信任锚文案/状态计算的共用口径（「认证系统」页与「信任锚」页共用）。 */

export function anchorSourceLabel(source: string): string {
  switch (source) {
    case "peer":
      return t("系统上报", "Reported by system");
    case "cred-issued":
      return t("cred 签发", "Issued by cred");
    case "manual":
      return t("管理员登记", "Registered by admin");
    default:
      return source || "—";
  }
}

export function anchorKindLabel(kind: string): string {
  if (kind === "ca") return t("CA 证书", "CA cert");
  if (kind === "leaf") return t("叶子证书", "Leaf cert");
  return kind;
}

export function anchorStatus(anchor: TrustAnchor): { label: string; className: string } {
  if (anchor.expired) {
    return { label: t("已过期", "Expired"), className: "state expired" };
  }
  if (!anchor.enabled) {
    return { label: t("候选（未启用）", "Candidate (disabled)"), className: "state expired" };
  }
  return { label: t("已启用", "Enabled"), className: "state active" };
}

export function formatAnchorIso(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso || "—";
  return new Date(ms).toLocaleString(dateLocale(), { hour12: false });
}

export function anchorExpiryText(anchor: TrustAnchor): string {
  const when = formatAnchorIso(anchor.not_after);
  if (anchor.expired) return when;
  const days = anchor.days_until_expiry;
  if (typeof days !== "number") return when;
  return `${when} · ${t("剩余 {n} 天", "{n} days left", { n: days })}`;
}

export function anchorScopeText(anchor: TrustAnchor): string {
  if (anchor.hosts && anchor.hosts.length > 0) return anchor.hosts.join(", ");
  return t("整服务（不限主机）", "Service-wide");
}

/** 拉取失败时的页面提示：给运营看人话，原始技术细节留给 title / 日志。 */
export function anchorPullProblem(status: TrustAnchorPullStatus): {
  text: string;
  detail: string | null;
} | null {
  const detail = status.last_error;
  if (status.supported === false) {
    return {
      text: t(
        "对方系统版本较旧，暂不支持提供信任证书；升级该系统后会自动恢复。",
        "This peer runs an older version and cannot serve trust certificates yet; upgrading it restores this automatically.",
      ),
      detail,
    };
  }
  if (!detail) return null;
  const lower = detail.toLowerCase();
  if (
    lower.includes("error sending request") ||
    lower.includes("timed out") ||
    lower.includes("connection") ||
    lower.includes("dns")
  ) {
    return {
      text: t(
        "连不上对方系统：请确认它在线，收数地址和证书有效；稍后会自动重试。",
        "Could not reach the peer: check that it is online and its endpoint and certificates are valid; it will retry automatically.",
      ),
      detail,
    };
  }
  if (lower.includes("trust_anchors_unavailable")) {
    return {
      text: t(
        "对方的信任证书配置有问题（证书文件缺失或无法解析）：请检查对方的配置。",
        "The peer's trust-certificate configuration is broken (missing or invalid certificate file): check its configuration.",
      ),
      detail,
    };
  }
  if (
    lower.includes("invalid trust anchor response") ||
    lower.includes("limit 64") ||
    lower.includes("anchor without id")
  ) {
    return {
      text: t(
        "对方返回的证书不合法：请检查对方的信任证书配置。",
        "The peer returned invalid trust certificates: check its trust-anchor configuration.",
      ),
      detail,
    };
  }
  return {
    text: t(
      "证书拉取失败：请确认对方在线、地址和证书有效；稍后会自动重试。",
      "Certificate pull failed: check that the peer is online and its endpoint and certificates are valid; it will retry automatically.",
    ),
    detail,
  };
}
