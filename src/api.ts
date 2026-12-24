/**
 * 与 `wist-cred` 的接口契约。
 *
 * 页面自己带凭据：`Authorization: Bearer <页面口令>`（存在本标签页，见 `auth.ts`），
 * 由 `wist-cred` 自己验。**不靠反代注入身份** —— 那是浏览器原生弹窗，没有登录框/登出。
 */

import { clearPassword, getPassword } from "./auth";

export interface Credential {
  credential_id: string;
  subject: string;
  owner: string;
  purpose: string;
  roles: string[];
  resources: Record<string, string[]>;
  audience: string;
  break_glass: boolean;
  issued_at: number;
  expires_at: number;
  revision: number;
  revoked_at: number | null;
  last_used_at: number | null;
}

/** 创建响应：多一个 `token`，**只出现这一次**。 */
export interface CreatedCredential extends Credential {
  token: string;
}

export interface CreateInput {
  /** 可选：不给时服务端用 `audience` 填（页面不问这一项）。 */
  subject?: string;
  purpose: string;
  roles: string[];
  audience: string;
  resources?: Record<string, string[]>;
  ttl_seconds?: number;
  break_glass?: boolean;
}

/** 签发上限：页面用它把超出上限的有效期选项标出来。 */
export interface IssuePolicy {
  max_ttl_seconds: number;
  break_glass_max_ttl_seconds: number;
  overlap_seconds: number;
  digest: string;
}

export function getPolicy(): Promise<IssuePolicy> {
  return request<IssuePolicy>("/policy");
}

/**
 * 凭据服务与部署栈的版本（`GET /api/v1/version`，**公开**、无需口令）。
 *
 * 页面自己那一版来自构建期注入的 `VITE_APP_VERSION`；另外两个只有服务端知道：
 * `version` 是 `wist-cred` 二进制，`stack_version` 是这套部署（`wist-cred-stack` 的 version.txt）。
 * 旧 cred 没有这条路由 / 不返回 `stack_version` 时都按「不知道」处理（页面显示 `—`），
 * 不编值 —— 一个假的版本号会让运维照着错版本排障。
 */
export interface ServiceVersion {
  name: string;
  version: string;
  stackVersion: string | null;
}

export async function getServiceVersion(): Promise<ServiceVersion> {
  const body = await request<{
    name?: string;
    version?: string;
    stack_version?: string | null;
  }>("/version");
  return {
    name: body.name ?? "wist-cred",
    version: body.version ?? "",
    stackVersion: body.stack_version ?? null,
  };
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  /** 解析后的响应体：少数错误会带上额外内容（例如签发成功但推送失败时的 `credential`）。 */
  readonly payload: unknown;
  /**
   * 服务端说这件事**过一会儿重试有没有意义**（`ProtocolError.retryable`）。
   *
   * `null` = 旧版 cred 没给这个字段（按下文文案保守处理）。
   * 它决定页面给「重试」按钮还是给「去修配置」的指引 —— 不要靠码猜。
   */
  readonly retryable: boolean | null;
  /** 结构化字段（`peer` / `upstream_status` / `upstream_code` …）。 */
  readonly fields: Record<string, string> | null;
  /** 与容器日志对账用的 id（响应体 `correlation_id`，同时也在 `x-request-id` 头里）。 */
  readonly correlationId: string | null;

  constructor(code: string, message: string, status: number, payload?: unknown) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.payload = payload;

    const error = (payload as {
      error?: { retryable?: boolean; fields?: Record<string, string>; correlation_id?: string };
    } | null)?.error;
    this.retryable = typeof error?.retryable === "boolean" ? error.retryable : null;
    this.fields = error?.fields ?? null;
    this.correlationId = error?.correlation_id ?? null;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const password = getPassword();
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      // 口令在页面里输入（不是反代注入）；没有就不带，服务端会回 401 让我们弹登录框。
      ...(password ? { authorization: `Bearer ${password}` } : {}),
      ...(init?.headers ?? {}),
    },
  });

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
    const code = error?.code ?? "unknown_error";
    // 服务端**明确**说这把口令不对时就地清掉：否则页面会拿着错口令每 10s 轮询，
    // 人看到的永远是“口令错误”，却不知道为什么一直重试。清掉后页面会弹登录框。
    if (response.status === 401 && code === "invalid_admin_bearer_token") {
      clearPassword();
    }
    throw new ApiError(code, error?.message ?? `HTTP ${response.status}`, response.status, body);
  }

  return body as T;
}

export async function listCredentials(): Promise<Credential[]> {
  const body = await request<{ credentials: Credential[] }>("/credentials");
  return body.credentials;
}

export function createCredential(input: CreateInput): Promise<CreatedCredential> {
  return request<CreatedCredential>("/credentials", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function revokeCredential(credentialId: string): Promise<Credential> {
  return request<Credential>(`/credentials/${encodeURIComponent(credentialId)}/revoke`, {
    method: "POST",
  });
}

/** 重新投递的结果：同一摘要、同一 revision，只是再推一次。 */
export interface Redelivery {
  credential_id: string;
  audience: string;
  delivered_to: string;
  revision: number;
}

/** 签发时推送失败（或验证方表丢了）用它补一次；不改任何字段。 */
export function redeliverCredential(credentialId: string): Promise<Redelivery> {
  return request<Redelivery>(`/credentials/${encodeURIComponent(credentialId)}/redeliver`, {
    method: "POST",
  });
}

// ── 验证方接入（onboarding）─────────────────────────────────────────────

/** 一个认证系统（验证方 X）。后端只给元数据与心跳状态，材料一概不出。 */
export interface OnboardingPeer {
  /** 名称：页面显示名，同时也是凭证的 `audience`。 */
  name: string;
  /** 证书 SAN。null = 对方还没登记（登记时自己上报）。 */
  host: string | null;
  /** 收摘要的地址；null = 只做手工分发。 */
  endpoint: string | null;
  /** 这个系统自己能验的角色；空 = 还没上报。 */
  roles: string[];
  /** 材料目录（接入命令里的 `--dir`）；null = 由脚本按场景取默认。 */
  install_dir: string | null;
  /** 接入脚本要不要顺手写配置（`--config`）；null = 只打印片段。 */
  config_path: string | null;
  /** 写完配置要让生效的命令（`--restart`）；null = 只提示。 */
  restart_cmd: string | null;
  /** 心跳探测地址（缺省由 endpoint 推到同源 /healthz）。 */
  probe_url: string | null;
  created_at: number;
  created_by: string;
  /**
   * `no_endpoint` = 这个系统根本没有收数地址（不是“还没探过”）：
   * cred 会直接跳过它，永远不会探活、也永远不会推送。不会自愈，要人补地址。
   */
  health: "up" | "down" | "unknown" | "no_endpoint";
  last_seen_at: number | null;
  latency_ms: number | null;
  last_error: string | null;
  /** 信任锚拉取状态（cred 主动从该系统的 /api/v1/internal/trust-anchors 拉取）。 */
  trust_anchors?: TrustAnchorPullStatus;
}

export interface TrustAnchorPullStatus {
  /** null = 还没试过；false = 对端不支持该端点。 */
  supported: boolean | null;
  remote_revision: string | null;
  last_applied_revision: string | null;
  anchors: number;
  last_attempt_at: number | null;
  last_success_at: number | null;
  last_error: string | null;
  last_trigger: string | null;
}

export interface PullTrustAnchorsResult {
  peer: string;
  anchors: number;
  created: number;
  changed: boolean;
  revision: string | null;
}

/** 手动触发一次信任锚拉取（同步；与后台自动拉取走同一条路径）。 */
export function pullPeerTrustAnchors(peer: string): Promise<PullTrustAnchorsResult> {
  return request<PullTrustAnchorsResult>(
    `/peers/${encodeURIComponent(peer)}/trust-anchors/pull`,
    { method: "POST" },
  );
}

export interface OnboardingState {
  peers: OnboardingPeer[];
  script_ttl_seconds: number;
  heartbeat_seconds: number;
  /** false = 这个部署没有签发 CA / 客户端 CA，接入做不了。 */
  enabled: boolean;
  /** false = 没有 [push]，凭据只能手工分发。 */
  push_enabled: boolean;
}

/** 一次性接入链接。`path` 是相对路径，绝对地址由页面按自己的 origin 拼。 */
export interface OnboardingLink {
  peer: string;
  /** null = 还没登记，主机名未知。 */
  host: string | null;
  /**
   * 一次性接入券（`wot_…`）：自注册页（`/__init`）要的就是它。
   *
   * cred 0.7 起直接给；**旧版没有这个字段**，此时用 `ticketFromPath(path)` 从
   * `/enroll/{券}/join.sh` 里取 —— 这样界面不必等 cred 发版。
   */
  ticket?: string;
  path: string;
  expires_in: number;
}

export interface CreatePeerInput {
  name: string;
  /**
   * 可选的收数地址（`https://…`）。
   *
   * 页面**不在新建时问**（后端一直允许缺省）：自注册（cred-peer 初始化）会带着它自己的
   * 地址进来；手工接入的系统建完后在列表里补。缺省时 `health` 会立刻是 `no_endpoint`。
   */
  endpoint?: string;
  /** 可选：证书 SAN；不给就从地址推。 */
  host?: string;
  healthz?: string;
  /** 可选：对方能验的角色；平常由它接入时上报。 */
  roles?: string[];
}

export function listOnboardingPeers(): Promise<OnboardingState> {
  return request<OnboardingState>("/peers");
}

export function createPeer(input: CreatePeerInput): Promise<OnboardingPeer> {
  return request<OnboardingPeer>("/peers", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function mintOnboardingLink(peer: string): Promise<OnboardingLink> {
  return request<OnboardingLink>(
    `/peers/${encodeURIComponent(peer)}/enrollment-tickets`,
    { method: "POST" },
  );
}

/**
 * 删除一个认证系统（`DELETE /api/v1/peers/{name}`）。
 *
 * 只把它从注册表里去掉：不再推送、不再探活；**已签发的凭据不跟着吊销** ——
 * 想停用要逐条撤销（页面在确认框里会说清这一点）。
 */
export async function deletePeer(name: string): Promise<void> {
  await request<{ removed: string }>(`/peers/${encodeURIComponent(name)}`, {
    method: "DELETE",
  });
}

/** 改收数地址；传 null = 退回手工分发。 */
export function setPeerEndpoint(
  peer: string,
  endpoint: string | null,
): Promise<OnboardingPeer> {
  return request<OnboardingPeer>(
    `/peers/${encodeURIComponent(peer)}/endpoint`,
    { method: "POST", body: JSON.stringify({ endpoint }) },
  );
}

// ── issuer keyset / root 轮转 ─────────────────────────────────────────────

export interface RootRotationRecord {
  /** Unix 秒。 */
  at: number;
  status: "completed" | "failed" | string;
  trigger: "manual" | "scheduled" | string;
  operator?: string | null;
  kid: string;
  generation: number;
  active_roots: string[];
  removed_roots: string[];
  error?: string | null;
}

/** `GET /api/v1/issuer-keys`：keyset 与 root 轮转状态（旧 cred 可能缺字段）。 */
export interface IssuerKeysView {
  generation: number;
  root_kids?: string[];
  root_public_keys?: string[];
  root_public_key?: string;
  root_rotation_pending?: string | null;
  root_rotation_phase?: string;
  root_rotation_interval_days?: number;
  last_root_rotated_at?: number | null;
  next_root_rotation_at?: number | null;
  root_rotation_last_error?: string | null;
  /** 后台轮换任务是否正在执行（手动/定时）。 */
  root_rotation_running?: boolean;
  /** 新的在前。 */
  root_rotations?: RootRotationRecord[];
}

export function getIssuerKeys(): Promise<IssuerKeysView> {
  return request<IssuerKeysView>("/issuer-keys");
}

/** 增加新 root（`POST /api/v1/issuer-keys/roots`）：旧/新双签 keyset，不检查 peer、不等确认。 */
export interface AddRootResult {
  kid: string;
  added: boolean;
  generation: number;
  roots: string[];
  public_key_line?: string;
  root_kids?: string[];
  root_rotation_pending?: string | null;
  root_rotation_phase?: string;
}

export function addIssuerRoot(kid?: string): Promise<AddRootResult> {
  return request<AddRootResult>("/issuer-keys/roots", {
    method: "POST",
    body: JSON.stringify(kid ? { kid } : {}),
  });
}

/** 手动轮换（异步）：`POST /api/v1/issuer-keys/rotate-root` 立即返回 202，后台继续执行。 */
export interface StartRotationResult {
  started: boolean;
  status?: string;
  kid?: string | null;
  timeout_seconds?: number;
  root_rotation_running?: boolean;
  root_rotation_pending?: string | null;
  root_rotation_phase?: string;
}

export function rotateIssuerRoot(timeoutSeconds = 180): Promise<StartRotationResult> {
  return request<StartRotationResult>("/issuer-keys/rotate-root", {
    method: "POST",
    body: JSON.stringify({ timeout_seconds: timeoutSeconds }),
  });
}

// ── 信任锚（各系统上报 / 登记的证书公钥）──────────────────────────────

/** 信任锚来源：服务侧持券上报 / cred 签发时自动登记 / 管理员手工登记。 */
export type TrustAnchorSource = "peer" | "cred-issued" | "manual" | string;

/** 一条信任锚（一张公钥证书）；列表默认不带 `pem`，展开时用详情接口取。 */
export interface TrustAnchor {
  id: string;
  kind: "ca" | "leaf" | string;
  /** 归属的服务 / 认证系统名。 */
  service: string;
  hosts: string[];
  sha256: string;
  subject: string;
  issuer: string;
  not_before: string;
  not_after: string;
  expired: boolean;
  days_until_expiry: number;
  enabled: boolean;
  source: TrustAnchorSource;
  scope?: "service-wide" | "hosts" | string;
  created_at: number;
  updated_at: number;
  /** 谁登记/上报的：`peer:<name>` / `cred-enroll` / 管理员身份。 */
  updated_by: string;
  /** 只有详情接口（或 `include_pem=true`）才带。 */
  pem?: string;
}

export interface TrustAnchorsView {
  revision: number;
  generated_at: string;
  anchors: TrustAnchor[];
  warnings?: string[];
}

export function listTrustAnchors(includePem = false): Promise<TrustAnchorsView> {
  return request<TrustAnchorsView>(
    includePem ? "/trust-anchors?include_pem=true" : "/trust-anchors",
  );
}

export function getTrustAnchor(id: string): Promise<TrustAnchor> {
  return request<TrustAnchor>(`/trust-anchors/${encodeURIComponent(id)}`);
}

/** 启用/禁用锚；上传的候选锚默认 `enabled=false`，启用后才进入 trust bundle。 */
export function setTrustAnchorEnabled(
  id: string,
  enabled: boolean,
): Promise<TrustAnchor> {
  return request<TrustAnchor>(
    `/trust-anchors/${encodeURIComponent(id)}/${enabled ? "enable" : "disable"}`,
    { method: "POST" },
  );
}

// ── 安全资源（订阅者秘密）────────────────────────────────────────────

/** 一个订阅者登记的公钥（X25519）。`kid` 由公钥推导。 */
export interface SecretSubscriberKey {
  peer: string;
  kid: string;
  public_key: string;
  created_at: number;
}

/** 一个资源集合：分发单位，带订阅者列表。 */
export interface SecretCollection {
  name: string;
  /** 展示名（来自定义表或人工填写）；纯展示用途。 */
  display_name?: string | null;
  subscribers: string[];
  created_at: number;
  updated_at: number;
  /** 只有列表接口带：集合下条目数。 */
  items?: number;
}

/** 已声明但尚未填值的条目（不是 SecretItem，不产生 revision / 投递）。 */
export interface SecretPendingItem {
  key: string;
  /** 曾经填过值但被删除了（有墓碑），需要重新填值。 */
  deleted: boolean;
}

/** 某个订阅者（声明方）最新一次同步到的定义表快照状态。 */
export interface SecretSchemaSource {
  peer: string;
  revision: string;
  fetched_at: number;
  generated_at: number;
  collections: number;
  supported?: boolean | null;
  last_attempt_at?: number | null;
  last_success_at?: number | null;
  last_error?: string | null;
  last_trigger?: string | null;
}

/** 定义表对账后的集合视图：是否存在、订阅者是否匹配、待填值条目。 */
export interface SecretSchemaCollectionView {
  key: string;
  display_name?: string | null;
  items: string[];
  declared_by: string[];
  conflict?: string | null;
  exists: boolean;
  subscribers: string[];
  missing_subscribers: string[];
  active_items: number;
  pending_items: SecretPendingItem[];
}

export interface SecretSchemasView {
  sources: SecretSchemaSource[];
  collections: SecretSchemaCollectionView[];
}

export interface SecretSchemaPullResult {
  peer: string;
  collections: number;
  changed: boolean;
  revision: string;
  pending: number;
}

/** 一个集合的条目页视图：已填值条目 + 定义表声明的待填值条目。 */
export interface SecretItemsView {
  collection: string;
  display_name?: string | null;
  declared: boolean;
  declared_by: string[];
  conflict?: string | null;
  items: SecretItem[];
  pending: SecretPendingItem[];
  undeclared: string[];
}

/** 一个订阅者的投递状态。 */
export interface SecretDeliveryState {
  delivered: boolean;
  last_error?: string | null;
  updated_at: number;
}

/** 一条资源条目（只返回元数据，不回显明文）。 */
export interface SecretItem {
  collection: string;
  key: string;
  revision: number;
  cek_id: string;
  updated_at: number;
  updated_by: string;
  subscribers: string[];
  deliveries: Record<string, SecretDeliveryState>;
}

/** 一次推送的结果（按订阅者）。 */
export interface SecretDeliveryResult {
  subscriber: string;
  delivered: boolean;
  error?: string;
}

export interface SecretItemResult {
  item: SecretItem;
  deliveries: SecretDeliveryResult[];
}

export interface SecretDeletionResult {
  deleted: boolean;
  collection: string;
  key: string;
  revision: number;
  deliveries: SecretDeliveryResult[];
}

export function listSecretCollections(): Promise<SecretCollection[]> {
  return request<{ collections: SecretCollection[] }>("/secret-collections").then(
    (body) => body.collections,
  );
}

export function upsertSecretCollection(
  name: string,
  subscribers: string[],
  displayName?: string,
): Promise<SecretCollection> {
  return request<SecretCollection>(`/secret-collections/${encodeURIComponent(name)}`, {
    method: "PUT",
    body: JSON.stringify({
      subscribers,
      ...(displayName && displayName.trim() ? { display_name: displayName.trim() } : {}),
    }),
  });
}

export function deleteSecretCollection(name: string): Promise<{ deleted: boolean; collection: string }> {
  return request<{ deleted: boolean; collection: string }>(
    `/secret-collections/${encodeURIComponent(name)}`,
    { method: "DELETE" },
  );
}

export function listSecretItems(collection: string): Promise<SecretItemsView> {
  return request<SecretItemsView>(
    `/secret-collections/${encodeURIComponent(collection)}/items`,
  );
}

export function listSecretSchemas(): Promise<SecretSchemasView> {
  return request<SecretSchemasView>("/secret-schemas");
}

export function pullSecretSchema(peer: string): Promise<SecretSchemaPullResult> {
  return request<SecretSchemaPullResult>(
    `/peers/${encodeURIComponent(peer)}/secret-schema/pull`,
    { method: "POST" },
  );
}

export function putSecretItem(
  collection: string,
  key: string,
  value: string,
): Promise<SecretItemResult> {
  return request<SecretItemResult>(
    `/secret-collections/${encodeURIComponent(collection)}/items/${encodeURIComponent(key)}`,
    { method: "PUT", body: JSON.stringify({ value }) },
  );
}

export function deleteSecretItem(
  collection: string,
  key: string,
): Promise<SecretDeletionResult> {
  return request<SecretDeletionResult>(
    `/secret-collections/${encodeURIComponent(collection)}/items/${encodeURIComponent(key)}`,
    { method: "DELETE" },
  );
}

export function redeliverSecretItem(
  collection: string,
  key: string,
): Promise<SecretItemResult> {
  return request<SecretItemResult>(
    `/secret-collections/${encodeURIComponent(collection)}/items/${encodeURIComponent(key)}/redeliver`,
    { method: "POST" },
  );
}

export function listSecretKeys(): Promise<SecretSubscriberKey[]> {
  return request<{ keys: SecretSubscriberKey[] }>("/secret-keys").then(
    (body) => body.keys,
  );
}

export function registerSecretKey(
  peer: string,
  publicKey: string,
): Promise<SecretSubscriberKey> {
  return request<{ key: SecretSubscriberKey }>(
    `/peers/${encodeURIComponent(peer)}/secret-key`,
    { method: "PUT", body: JSON.stringify({ public_key: publicKey }) },
  ).then((body) => body.key);
}

