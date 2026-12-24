import { Fragment, useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

import {
  deleteSecretCollection,
  listSecretCollections,
  listSecretKeys,
  listSecretSchemas,
  pullSecretSchema,
  upsertSecretCollection,
} from "../api";
import type {
  OnboardingPeer,
  SecretCollection,
  SecretSchemaCollectionView,
  SecretSchemasView,
  SecretSubscriberKey,
} from "../api";
import { ConfirmDialog } from "../ConfirmDialog";
import { t } from "../i18n";
import { describe, formatTime } from "../ui";

interface Props {
  /** 已登记的认证系统：可作为订阅者选用（订阅者名就是系统名）。 */
  peers: OnboardingPeer[];
  /** 去「集合条目」页管理某个集合的条目。 */
  onManageItems: (collection: string) => void;
}

/**
 * 安全资源 · 资源集合：订阅关系（集合 → 订阅者）+ 订阅者声明的集合定义表。
 *
 * 条目的增删改在「资源管理」页（两页分开，避免一个页面里既有集合配置又有条目操作）。
 */
export default function SecretCollections({ peers, onManageItems }: Props) {
  const [collections, setCollections] = useState<SecretCollection[]>([]);
  const [keys, setKeys] = useState<SecretSubscriberKey[]>([]);
  const [schemas, setSchemas] = useState<SecretSchemasView>({ sources: [], collections: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [collectionName, setCollectionName] = useState("");
  const [collectionDisplayName, setCollectionDisplayName] = useState("");
  const [collectionSubscribers, setCollectionSubscribers] = useState<string[]>([]);
  /** 当前表单是否由定义表预填（集合 key 只读，避免手输写错）。 */
  const [collectionFromSchema, setCollectionFromSchema] = useState(false);
  const [collectionBusy, setCollectionBusy] = useState(false);
  const [expandedCollection, setExpandedCollection] = useState<string | null>(null);

  const [schemaPeer, setSchemaPeer] = useState("");
  const [pullingSchema, setPullingSchema] = useState(false);

  const [pendingDeleteCollection, setPendingDeleteCollection] =
    useState<SecretCollection | null>(null);
  const [deleting, setDeleting] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [nextCollections, nextKeys, nextSchemas] = await Promise.all([
        listSecretCollections(),
        listSecretKeys(),
        listSecretSchemas(),
      ]);
      setCollections(nextCollections);
      setKeys(nextKeys);
      setSchemas(nextSchemas);
      setError(null);
    } catch (err) {
      setError(describe(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const subscriberOptions = Array.from(
    new Set([
      ...peers.map((peer) => peer.name),
      ...collections.flatMap((collection) => collection.subscribers),
      ...keys.map((key) => key.peer),
      ...schemas.sources.map((source) => source.peer),
      ...collectionSubscribers,
    ]),
  ).sort();

  const schemaPeerOptions = Array.from(
    new Set([
      ...peers.map((peer) => peer.name),
      ...schemas.sources.map((source) => source.peer),
      ...(schemaPeer.trim() ? [schemaPeer.trim()] : []),
    ]),
  ).sort();
  const effectiveSchemaPeer =
    schemaPeer ||
    (schemaPeerOptions.includes("wist-center") ? "wist-center" : schemaPeerOptions[0] ?? "");

  async function submitCollection(event: FormEvent) {
    event.preventDefault();
    const name = collectionName.trim();
    if (!name || collectionSubscribers.length === 0) return;
    setCollectionBusy(true);
    try {
      await upsertSecretCollection(name, collectionSubscribers, collectionDisplayName);
      setCollectionName("");
      setCollectionDisplayName("");
      setCollectionSubscribers([]);
      setCollectionFromSchema(false);
      setActionError(null);
      setNotice(t("集合已创建：{name}", "Collection created: {name}", { name }));
      await reload();
    } catch (err) {
      setActionError(describe(err));
    } finally {
      setCollectionBusy(false);
    }
  }

  function toggleSubscriber(name: string) {
    setCollectionSubscribers((current) =>
      current.includes(name) ? current.filter((item) => item !== name) : [...current, name],
    );
  }

  function keyFor(peer: string): SecretSubscriberKey | undefined {
    return keys
      .filter((key) => key.peer === peer)
      .sort((left, right) => right.created_at - left.created_at)[0];
  }

  function missingKeyHint(peer: string): string {
    const health = peers.find((item) => item.name === peer)?.health;
    if (health === "up") {
      return t(
        "订阅者在线但未上报公钥（请确认它已升级到支持安全资源的版本，/healthz 上报 secret_public_key，并启用了秘密存储）",
        "Subscriber is online but reports no public key (check that it runs a version with resource-secret support reporting secret_public_key on /healthz, and has its secret store enabled)",
      );
    }
    if (health === "no_endpoint") {
      return t(
        "订阅者未登记收数地址，无法上报公钥",
        "Subscriber has no ingest endpoint, so it cannot report a public key",
      );
    }
    return t(
      "未上报公钥（订阅者上线后自动登记）",
      "No public key yet (registered automatically when online)",
    );
  }

  function toggleExpanded(name: string) {
    setExpandedCollection((current) => (current === name ? null : name));
  }

  async function pullSchema() {
    const peer = effectiveSchemaPeer;
    if (!peer) return;
    setPullingSchema(true);
    setActionError(null);
    try {
      const result = await pullSecretSchema(peer);
      setNotice(
        t(
          "已从 {peer} 拉取集合定义：{collections} 个集合，{pending} 个待填值条目",
          "Pulled collection schema from {peer}: {collections} collection(s), {pending} pending item(s)",
          { peer, collections: result.collections, pending: result.pending },
        ),
      );
      await reload();
    } catch (err) {
      setActionError(describe(err));
    } finally {
      setPullingSchema(false);
    }
  }

  function prefillFromSchema(declaration: SecretSchemaCollectionView) {
    setCollectionName(declaration.key);
    setCollectionDisplayName(declaration.display_name ?? "");
    setCollectionSubscribers([...declaration.declared_by]);
    setCollectionFromSchema(true);
    setNotice(
      t(
        "已按定义预填集合 {key}；请确认订阅者后点击「新建集合」。",
        "Prefilled collection {key} from the schema; confirm subscribers and click Create collection.",
        { key: declaration.key },
      ),
    );
  }

  async function confirmDeleteCollection() {
    if (!pendingDeleteCollection) return;
    setDeleting(true);
    try {
      const name = pendingDeleteCollection.name;
      await deleteSecretCollection(name);
      setPendingDeleteCollection(null);
      setActionError(null);
      setNotice(t("集合已删除：{name}", "Collection deleted: {name}", { name }));
      await reload();
    } catch (err) {
      setActionError(describe(err));
      setPendingDeleteCollection(null);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      {error && <div className="banner error">{error}</div>}
      {actionError && <div className="banner error">{actionError}</div>}
      {notice && <div className="banner link">{notice}</div>}

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>{t("集合定义（来自订阅者）", "Collection schema (from subscribers)")}</h2>
          </div>
          <div className="head-actions">
            <select
              aria-label={t("定义来源订阅者", "Schema source subscriber")}
              value={effectiveSchemaPeer}
              disabled={schemaPeerOptions.length === 0 || pullingSchema}
              onChange={(event) => setSchemaPeer(event.target.value)}
            >
              {schemaPeerOptions.map((peer) => (
                <option key={peer} value={peer}>
                  {peer}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!effectiveSchemaPeer || pullingSchema}
              onClick={() => void pullSchema()}
            >
              {pullingSchema
                ? t("拉取中…", "Pulling…")
                : t("拉取定义", "Pull schema")}
            </button>
          </div>
        </div>

        {schemas.sources.length === 0 ? (
          <p className="muted empty">
            {t(
              "还没有拉取过定义表。选择订阅者（如 wist-center）后点击「拉取定义」。",
              "No schema pulled yet. Pick a subscriber (e.g. wist-center) and click Pull schema.",
            )}
          </p>
        ) : (
          <>
            <div className="secret-schema-sources">
              {schemas.sources.map((source) => (
                <div key={source.peer} className="small">
                  <span className="mono">{source.peer}</span>
                  <span className="muted">
                    {" · "}
                    {t("同步于", "synced")} {formatTime(source.fetched_at)}
                    {" · "}
                    {source.collections} {t("个集合", "collection(s)")}
                    {source.last_error ? (
                      <span className="state revoked" title={source.last_error}>
                        {" · "}
                        {t("最近拉取失败", "last pull failed")}
                      </span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>

            {schemas.collections.length === 0 ? (
              <p className="muted empty">
                {t("定义表里没有声明任何集合。", "The schema declares no collections.")}
              </p>
            ) : (
              <table className="secret-table">
                <thead>
                  <tr>
                    <th>{t("集合", "Collection")}</th>
                    <th>{t("声明者 / 订阅者", "Declared by / subscribers")}</th>
                    <th>{t("条目进度", "Items")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {schemas.collections.map((declaration) => (
                    <tr key={declaration.key}>
                      <td className="mono">
                        {declaration.display_name && (
                          <div className="small">{declaration.display_name}</div>
                        )}
                        <div>{declaration.key}</div>
                        {declaration.conflict && (
                          <div className="small state revoked">{declaration.conflict}</div>
                        )}
                      </td>
                      <td className="small">
                        <div>{declaration.declared_by.join(" · ")}</div>
                        {declaration.exists ? (
                          <div className="muted">
                            {declaration.subscribers.join(" · ")}
                          </div>
                        ) : (
                          <div className="muted">
                            {t("集合尚未创建", "Collection not created yet")}
                          </div>
                        )}
                        {declaration.missing_subscribers.length > 0 && (
                          <div className="state revoked">
                            {t(
                              "订阅者不一致：缺少 {peers}（订阅者固化，需删除重建）",
                              "Subscriber mismatch: missing {peers} (subscribers are fixed; delete and recreate)",
                              { peers: declaration.missing_subscribers.join(" · ") },
                            )}
                          </div>
                        )}
                      </td>
                      <td className="small">
                        {t(
                          "已填 {active} / 共 {total}",
                          "{active} filled / {total} total",
                          {
                            active: declaration.active_items,
                            total: declaration.items.length,
                          },
                        )}
                        {declaration.pending_items.length > 0 && (
                          <div className="muted">
                            {t(
                              "{n} 个待填值",
                              "{n} pending",
                              { n: declaration.pending_items.length },
                            )}
                          </div>
                        )}
                      </td>
                      <td className="row-actions">
                        {!declaration.exists ? (
                          <button
                            type="button"
                            className="ghost"
                            disabled={
                              declaration.conflict !== null &&
                              declaration.conflict !== undefined
                            }
                            onClick={() => prefillFromSchema(declaration)}
                          >
                            {t("按定义创建", "Create from schema")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => onManageItems(declaration.key)}
                          >
                            {t("管理条目", "Manage items")}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>{t("资源集合", "Resource collections")}</h2>
          </div>
          <span className="muted small">
            {loading ? t("加载中…", "Loading…") : t("{n} 个", "{n}", { n: collections.length })}
          </span>
        </div>

        <form onSubmit={(event) => void submitCollection(event)}>
          <div className="grid">
            <label>
              {t("集合 key", "Collection key")}
              <input
                required
                value={collectionName}
                readOnly={collectionFromSchema}
                placeholder="gateway-maintenance"
                pattern="[A-Za-z0-9._-]+"
                title={t(
                  "字母、数字、点、下划线、连字符",
                  "Letters, digits, dot, underscore and hyphen",
                )}
                onChange={(event) => setCollectionName(event.target.value)}
              />
            </label>
            <label>
              {t("展示名（可选）", "Display name (optional)")}
              <input
                value={collectionDisplayName}
                readOnly={collectionFromSchema}
                placeholder={t("网关维护码", "Gateway maintenance")}
                onChange={(event) => setCollectionDisplayName(event.target.value)}
              />
            </label>
            <div className="field">
              <span className="field-label">
                {t("订阅者（至少选择一个）", "Subscribers (pick at least one)")}
              </span>
              {collectionFromSchema && (
                <button
                  type="button"
                  className="linklike small"
                  onClick={() => setCollectionFromSchema(false)}
                >
                  {t("不再锁定定义预填", "Stop locking schema prefill")}
                </button>
              )}
              {subscriberOptions.length === 0 ? (
                <span className="field-hint">
                  {t(
                    "还没有可选的系统：先到「认证系统」页接入。",
                    "No systems to choose from yet: enroll one under Auth systems first.",
                  )}
                </span>
              ) : (
                <>
                  <div className="chips">
                    {subscriberOptions.map((name) => {
                      const active = collectionSubscribers.includes(name);
                      return (
                        <button
                          key={name}
                          type="button"
                          className={active ? "chip active" : "chip"}
                          aria-pressed={active}
                          onClick={() => toggleSubscriber(name)}
                        >
                          {name}
                        </button>
                      );
                    })}
                  </div>
                  {collectionSubscribers.length === 0 && (
                    <span className="field-hint">
                      {t(
                        "集合创建后订阅者不可变更；需要改订阅者请删掉重建。",
                        "Subscribers are fixed after creation; delete and recreate the collection to change them.",
                      )}
                    </span>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="panel-foot">
            <span />
            <div className="head-actions">
              <button
                type="submit"
                disabled={
                  collectionBusy ||
                  !collectionName.trim() ||
                  collectionSubscribers.length === 0
                }
              >
                {collectionBusy ? t("创建中…", "Creating…") : t("新建集合", "Create collection")}
              </button>
            </div>
          </div>
        </form>

        {collections.length === 0 ? (
          <p className="muted empty">
            {loading
              ? t("加载中…", "Loading…")
              : t("还没有资源集合。上面建一个。", "No collections yet. Create one above.")}
          </p>
        ) : (
          <table className="secret-table">
            <thead>
              <tr>
                <th>{t("集合", "Collection")}</th>
                <th>{t("订阅者", "Subscribers")}</th>
                <th>{t("条目数", "Items")}</th>
                <th>{t("更新时间", "Updated")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {collections.map((collection) => (
                <Fragment key={collection.name}>
                  <tr>
                    <td className="mono">
                      {collection.display_name && (
                        <div className="small">{collection.display_name}</div>
                      )}
                      <div>{collection.name}</div>
                    </td>
                    <td className="small">
                      {collection.subscribers.length > 0 ? (
                        <div className="secret-subscribers-cell">
                          <span>{collection.subscribers.join(" · ")}</span>
                          <button
                            type="button"
                            className="linklike"
                            onClick={() => toggleExpanded(collection.name)}
                          >
                            {expandedCollection === collection.name
                              ? t("收起公钥", "Hide keys")
                              : t("查看公钥", "Show keys")}
                          </button>
                        </div>
                      ) : (
                        t("（无）", "(none)")
                      )}
                    </td>
                    <td className="small">{collection.items ?? 0}</td>
                    <td className="small">{formatTime(collection.updated_at)}</td>
                    <td className="row-actions">
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => onManageItems(collection.name)}
                      >
                        {t("管理条目", "Manage items")}
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => setPendingDeleteCollection(collection)}
                      >
                        {t("删除", "Delete")}
                      </button>
                    </td>
                  </tr>
                  {expandedCollection === collection.name && (
                    <tr className="secret-expanded-row">
                      <td colSpan={5}>
                        <div className="secret-subscriber-keys">
                          {collection.subscribers.map((subscriber) => {
                            const key = keyFor(subscriber);
                            return (
                              <div key={subscriber} className="secret-subscriber-key">
                                <span className="mono">{subscriber}</span>
                                {key ? (
                                  <>
                                    <span className="mono small muted">{key.kid}</span>
                                    <span className="mono small secret-pubkey">
                                      {key.public_key}
                                    </span>
                                    <span className="small muted">
                                      {formatTime(key.created_at)}
                                    </span>
                                  </>
                                ) : (
                                  <span className="small muted">
                                    {missingKeyHint(subscriber)}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <ConfirmDialog
        open={pendingDeleteCollection !== null}
        title={t("删除资源集合", "Delete resource collection")}
        busy={deleting}
        requireText={pendingDeleteCollection?.name ?? ""}
        onCancel={() => setPendingDeleteCollection(null)}
        onConfirm={() => void confirmDeleteCollection()}
      >
        <p>
          {t(
            "集合删除后，订阅者不会再收到它的条目；已推送出去的密文不会因此失效（需要轮换真实凭据）。",
            "After deletion, subscribers stop receiving its items; ciphertext already delivered does not become invalid (rotate the real credential).",
          )}
        </p>
      </ConfirmDialog>
    </>
  );
}
