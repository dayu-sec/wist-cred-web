import type { OnboardingPeer, TrustAnchor } from "../api";

/** 测试用信任锚；按需覆盖字段。 */
export function makeAnchor(overrides: Partial<TrustAnchor> = {}): TrustAnchor {
  return {
    id: "wist-hub-leaf",
    kind: "leaf",
    service: "wist-hub",
    hosts: ["hub.local"],
    sha256: "a".repeat(64),
    subject: "CN=hub.local",
    issuer: "CN=wist site server CA",
    not_before: "2026-12-01T00:00:00+00:00",
    not_after: "2036-12-01T00:00:00+00:00",
    expired: false,
    days_until_expiry: 3650,
    enabled: false,
    source: "peer",
    scope: "hosts",
    created_at: 1797789662,
    updated_at: 1797789662,
    updated_by: "peer:wist-hub",
    ...overrides,
  };
}

/** 测试用认证系统。 */
export function makePeer(overrides: Partial<OnboardingPeer> = {}): OnboardingPeer {
  return {
    name: "wist-hub",
    host: "hub.local",
    endpoint: "https://hub.local:19303/api/v1/internal/credentials",
    roles: ["read"],
    install_dir: null,
    config_path: null,
    restart_cmd: null,
    probe_url: null,
    created_at: 1797300416,
    created_by: "admin:abc",
    health: "up",
    last_seen_at: 1797789662,
    latency_ms: 12,
    last_error: null,
    ...overrides,
  };
}
