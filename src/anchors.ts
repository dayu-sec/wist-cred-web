import type { TrustAnchor } from "./api";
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
