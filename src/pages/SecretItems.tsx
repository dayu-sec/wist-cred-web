import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

import {
  deleteSecretItem,
  listSecretCollections,
  listSecretItems,
  putSecretItem,
  redeliverSecretItem,
} from "../api";
import type {
  SecretCollection,
  SecretDeliveryResult,
  SecretItem,
  SecretPendingItem,
} from "../api";
import { ConfirmDialog } from "../ConfirmDialog";
import { t } from "../i18n";
import { describe, formatTime } from "../ui";

interface Props {
  /** 从「资源集合」页点「管理条目」带过来的集合名。 */
  initialCollection?: string | null;
  /** 回「资源集合」页。 */
  onGoCollections: () => void;
}

function deliverySummary(results: SecretDeliveryResult[]): string {
  const delivered = results.filter((item) => item.delivered).length;
  const failed = results.filter((item) => !item.delivered);
  if (failed.length === 0) {
    return t("{n} 个订阅者已送达", "Delivered to {n} subscriber(s)", { n: delivered });
  }
  const detail = failed
    .map((item) => `${item.subscriber}（${item.error ?? "—"}）`)
    .join("；");
  return t(
    "{ok} 个已送达，{failed} 个失败：{detail}",
    "{ok} delivered, {failed} failed: {detail}",
    { ok: delivered, failed: failed.length, detail },
  );
}

/**
 * 安全资源 · 集合条目：选中一个集合后管理它的条目（保存并推送 / 重推 / 删除）。
 *
 * 订阅者与集合配置在「资源集合」页（两个页面分开）。
 */
export default function SecretItems({ initialCollection, onGoCollections }: Props) {
  const [collections, setCollections] = useState<SecretCollection[]>([]);
  const [collectionsLoading, setCollectionsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selected, setSelected] = useState<string | null>(null);
  const [items, setItems] = useState<SecretItem[]>([]);
  const [pending, setPending] = useState<SecretPendingItem[]>([]);
  const [undeclared, setUndeclared] = useState<string[]>([]);
  const [displayName, setDisplayName] = useState<string | null>(null);
  const [declaredBy, setDeclaredBy] = useState<string[]>([]);
  const [schemaConflict, setSchemaConflict] = useState<string | null>(null);
  const [itemsLoading, setItemsLoading] = useState(false);

  const [itemKey, setItemKey] = useState("");
  const [itemValue, setItemValue] = useState("");
  const [itemBusy, setItemBusy] = useState(false);
  const [busyItem, setBusyItem] = useState<string | null>(null);

  const [pendingDeleteItem, setPendingDeleteItem] = useState<SecretItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const reloadCollections = useCallback(async () => {
    setCollectionsLoading(true);
    try {
      const next = await listSecretCollections();
      setCollections(next);
      setError(null);
      setSelected((current) => {
        if (current && next.some((item) => item.name === current)) return current;
        if (
          initialCollection &&
          next.some((item) => item.name === initialCollection)
        ) {
          return initialCollection;
        }
        return next[0]?.name ?? null;
      });
    } catch (err) {
      setError(describe(err));
    } finally {
      setCollectionsLoading(false);
    }
  }, [initialCollection]);

  useEffect(() => {
    void reloadCollections();
  }, [reloadCollections]);

  const reloadItems = useCallback(async (name: string) => {
    setItemsLoading(true);
    try {
      const view = await listSecretItems(name);
      setItems(view.items);
      setPending(view.pending ?? []);
      setUndeclared(view.undeclared ?? []);
      setDisplayName(view.display_name ?? null);
      setDeclaredBy(view.declared_by ?? []);
      setSchemaConflict(view.conflict ?? null);
    } catch (err) {
      setActionError(describe(err));
    } finally {
      setItemsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selected) {
      setItems([]);
      setPending([]);
      setUndeclared([]);
      setDisplayName(null);
      setDeclaredBy([]);
      setSchemaConflict(null);
      return;
    }
    void reloadItems(selected);
  }, [selected, reloadItems]);

  async function submitItem(event: FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setItemBusy(true);
    try {
      const result = await putSecretItem(selected, itemKey.trim(), itemValue);
      setItemKey("");
      setItemValue("");
      setActionError(null);
      setNotice(
        t(
          "条目已保存并推送（revision {revision}）：{summary}",
          "Item saved and pushed (revision {revision}): {summary}",
          {
            revision: result.item.revision,
            summary: deliverySummary(result.deliveries),
          },
        ),
      );
      await reloadItems(selected);
    } catch (err) {
      setActionError(describe(err));
    } finally {
      setItemBusy(false);
    }
  }

  async function redeliver(item: SecretItem) {
    if (!selected) return;
    setBusyItem(item.key);
    setActionError(null);
    try {
      const result = await redeliverSecretItem(selected, item.key);
      setNotice(
        t(
          "已重推 {key}（revision {revision}）：{summary}",
          "Redelivered {key} (revision {revision}): {summary}",
          {
            key: item.key,
            revision: item.revision,
            summary: deliverySummary(result.deliveries),
          },
        ),
      );
      await reloadItems(selected);
    } catch (err) {
      setActionError(describe(err));
    } finally {
      setBusyItem(null);
    }
  }

  async function confirmDeleteItem() {
    if (!pendingDeleteItem || !selected) return;
    setDeleting(true);
    try {
      const key = pendingDeleteItem.key;
      await deleteSecretItem(selected, key);
      setPendingDeleteItem(null);
      setActionError(null);
      setNotice(t("条目已删除并推送：{key}", "Item deleted and pushed: {key}", { key }));
      await reloadItems(selected);
    } catch (err) {
      setActionError(describe(err));
      setPendingDeleteItem(null);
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
            <h2>{t("资源管理", "Resource management")}</h2>
          </div>
          <div className="head-actions">
            <span className="muted small">
              {selected
                ? itemsLoading
                  ? t("加载中…", "Loading…")
                  : pending.length > 0
                    ? t("{n} 条（{pending} 个待填值）", "{n} item(s) ({pending} pending)", {
                        n: items.length + pending.length,
                        pending: pending.length,
                      })
                    : t("{n} 条", "{n} item(s)", { n: items.length })
                : t("未选择集合", "No collection selected")}
            </span>
            <button type="button" className="ghost" onClick={onGoCollections}>
              {t("资源订阅 →", "Subscriptions →")}
            </button>
            {selected && (
              <button
                type="button"
                className="ghost"
                onClick={() => void reloadItems(selected)}
              >
                {t("刷新", "Refresh")}
              </button>
            )}
          </div>
        </div>

        {collectionsLoading ? (
          <p className="muted empty">{t("加载中…", "Loading…")}</p>
        ) : collections.length === 0 ? (
          <p className="muted empty">
            {t(
              "还没有资源集合：先到「资源订阅」页创建集合与订阅者。",
              "No collections yet: create one with its subscribers under Subscriptions first.",
            )}
          </p>
        ) : (
          <>
            <div className="tabs collection-tabs" role="tablist">
              {collections.map((collection) => (
                <button
                  key={collection.name}
                  type="button"
                  role="tab"
                  aria-selected={selected === collection.name}
                  className={selected === collection.name ? "tab active" : "tab"}
                  title={collection.subscribers.join(" · ") || t("无订阅者", "no subscribers")}
                  onClick={() => setSelected(collection.name)}
                >
                  {collection.display_name ? collection.display_name : collection.name}
                  <span className="badge">{collection.items ?? 0}</span>
                </button>
              ))}
            </div>

            {displayName && displayName !== selected && (
              <p className="field-hint secret-items-hint">
                {t("集合：{name}", "Collection: {name}", { name: selected ?? "" })}
              </p>
            )}
            {declaredBy.length > 0 && (
              <p className="field-hint secret-items-hint">
                {t(
                  "定义由 {peers} 声明；待填值条目只显示占位，不会产生空密文或投递。",
                  "Declared by {peers}; pending items are placeholders only — no empty ciphertext or delivery is created.",
                  { peers: declaredBy.join(" · ") },
                )}
              </p>
            )}
            {schemaConflict && (
              <div className="banner error">{schemaConflict}</div>
            )}
            <p className="field-hint secret-items-hint">
              {t(
                "保存会加密并推送给全部订阅者；页面不回显明文，修改请重新输入值。",
                "Saving encrypts and pushes to all subscribers; values are never shown again — re-enter to update.",
              )}
            </p>

            <form onSubmit={(event) => void submitItem(event)}>
              <div className="grid">
                <label>
                  {t("条目名", "Item key")}
                  <input
                    required
                    className="mono"
                    value={itemKey}
                    placeholder="X4"
                    pattern="[A-Za-z0-9._-]+"
                    title={t(
                      "字母、数字、点、下划线、连字符",
                      "Letters, digits, dot, underscore and hyphen",
                    )}
                    autoComplete="off"
                    onChange={(event) => setItemKey(event.target.value)}
                  />
                </label>
                <label>
                  {t("秘密值", "Secret value")}
                  <input
                    required
                    type="password"
                    value={itemValue}
                    placeholder={t("录入后不可回显", "Not shown again after saving")}
                    autoComplete="new-password"
                    onChange={(event) => setItemValue(event.target.value)}
                  />
                </label>
              </div>
              <div className="panel-foot">
                <span />
                <div className="head-actions">
                  <button type="submit" disabled={itemBusy || !itemKey.trim() || !itemValue}>
                    {itemBusy
                      ? t("保存并推送中…", "Saving and pushing…")
                      : t("保存并推送", "Save and push")}
                  </button>
                </div>
              </div>
            </form>

            {items.length === 0 && pending.length === 0 ? (
              <p className="muted empty">
                {itemsLoading
                  ? t("加载中…", "Loading…")
                  : t("这个集合还没有条目。上面录入一个。", "This collection has no items yet. Add one above.")}
              </p>
            ) : (
              <table className="secret-table">
                <thead>
                  <tr>
                    <th>{t("条目", "Key")}</th>
                    <th>{t("版本", "Revision")}</th>
                    <th>{t("更新时间", "Updated")}</th>
                    <th>{t("投递状态", "Delivery")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pending.map((item) => (
                    <tr key={`pending:${item.key}`}>
                      <td className="mono">
                        {item.key}
                        <div className="small muted">
                          {item.deleted
                            ? t("已声明但已删除，待重新填值", "Declared but deleted; refill needed")
                            : t("已声明未填值", "Declared, value not set")}
                        </div>
                      </td>
                      <td className="small">—</td>
                      <td className="small">—</td>
                      <td className="small muted">
                        {t("尚未发布", "Not published")}
                      </td>
                      <td className="row-actions">
                        <button
                          type="button"
                          className="ghost"
                          onClick={() => {
                            setItemKey(item.key);
                            setItemValue("");
                          }}
                        >
                          {t("填值", "Fill value")}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {items.map((item) => (
                    <tr key={item.key}>
                      <td className="mono">
                        {item.key}
                        <div className="small muted">cek {item.cek_id.slice(0, 12)}…</div>
                        {undeclared.includes(item.key) && (
                          <div className="small muted">
                            {t("未在定义表中声明", "Not declared in schema")}
                          </div>
                        )}
                      </td>
                      <td className="small">#{item.revision}</td>
                      <td className="small">
                        {formatTime(item.updated_at)}
                        <div className="small muted">{item.updated_by}</div>
                      </td>
                      <td className="small">
                        <div className="secret-deliveries">
                          {item.subscribers.map((subscriber) => {
                            const state = item.deliveries[subscriber];
                            const delivered = state?.delivered === true;
                            return (
                              <span
                                key={subscriber}
                                className={delivered ? "state active" : "state revoked"}
                                title={state?.last_error ?? undefined}
                              >
                                {subscriber}：{delivered ? t("已送达", "delivered") : t("未送达", "failed")}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="row-actions">
                        <button
                          type="button"
                          className="ghost"
                          disabled={busyItem !== null}
                          onClick={() => void redeliver(item)}
                        >
                          {busyItem === item.key ? t("重推中…", "Pushing…") : t("重推", "Redeliver")}
                        </button>
                        <button
                          type="button"
                          className="danger"
                          onClick={() => setPendingDeleteItem(item)}
                        >
                          {t("删除", "Delete")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </section>

      <ConfirmDialog
        open={pendingDeleteItem !== null}
        title={t("删除资源条目", "Delete resource item")}
        busy={deleting}
        onCancel={() => setPendingDeleteItem(null)}
        onConfirm={() => void confirmDeleteItem()}
      >
        <p>
          {t(
            "删除会向订阅者推送墓碑，订阅者内存里的明文与本地密文都会清掉。",
            "Deletion pushes a tombstone; the subscriber clears both the in-memory plaintext and the cached ciphertext.",
          )}
        </p>
      </ConfirmDialog>
    </>
  );
}
