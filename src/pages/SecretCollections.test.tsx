import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  SecretCollection,
  SecretSchemasView,
  SecretSubscriberKey,
} from "../api";
import { makePeer } from "../test/fixtures";
import SecretCollections from "./SecretCollections";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    deleteSecretCollection: vi.fn(),
    listSecretCollections: vi.fn(),
    listSecretKeys: vi.fn(),
    listSecretSchemas: vi.fn(),
    pullSecretSchema: vi.fn(),
    upsertSecretCollection: vi.fn(),
  };
});

import {
  deleteSecretCollection,
  listSecretCollections,
  listSecretKeys,
  listSecretSchemas,
  pullSecretSchema,
  upsertSecretCollection,
} from "../api";

const mockedCollections = vi.mocked(listSecretCollections);
const mockedKeys = vi.mocked(listSecretKeys);
const mockedSchemas = vi.mocked(listSecretSchemas);
const mockedPullSchema = vi.mocked(pullSecretSchema);
const mockedUpsert = vi.mocked(upsertSecretCollection);
const mockedDeleteCollection = vi.mocked(deleteSecretCollection);

function schemas(overrides: Partial<SecretSchemasView> = {}): SecretSchemasView {
  return { sources: [], collections: [], ...overrides };
}

const PEER_KEY = "a".repeat(64);

function collection(overrides: Partial<SecretCollection> = {}): SecretCollection {
  return {
    name: "gateway-maintenance",
    subscribers: ["wist-center"],
    created_at: 1_797_000_000,
    updated_at: 1_797_000_100,
    items: 1,
    ...overrides,
  };
}

function key(overrides: Partial<SecretSubscriberKey> = {}): SecretSubscriberKey {
  return {
    peer: "wist-center",
    kid: "x25519-0123456789abcdef",
    public_key: PEER_KEY,
    created_at: 1_797_000_000,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedCollections.mockResolvedValue([collection()]);
  mockedKeys.mockResolvedValue([key()]);
  mockedSchemas.mockResolvedValue(schemas());
  mockedPullSchema.mockResolvedValue({
    peer: "wist-center",
    collections: 1,
    changed: true,
    revision: "a".repeat(64),
    pending: 1,
  });
  mockedUpsert.mockResolvedValue(collection());
  mockedDeleteCollection.mockResolvedValue({
    deleted: true,
    collection: "gateway-maintenance",
  });
});

function renderPage(
  onManageItems = vi.fn(),
  peers = [makePeer({ name: "wist-hub" }), makePeer({ name: "wist-center" })],
) {
  render(<SecretCollections peers={peers} onManageItems={onManageItems} />);
  return { onManageItems };
}

describe("SecretCollections 页", () => {
  it("展示资源集合；展开订阅者可看公钥；点「管理条目」跳到条目页", async () => {
    const user = userEvent.setup();
    const { onManageItems } = renderPage();

    expect(await screen.findByText("gateway-maintenance")).toBeInTheDocument();
    expect(screen.queryByText("x25519-0123456789abcdef")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "查看公钥" }));
    expect(screen.getByText("x25519-0123456789abcdef")).toBeInTheDocument();
    expect(screen.getByText(PEER_KEY)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "管理条目" }));
    expect(onManageItems).toHaveBeenCalledWith("gateway-maintenance");
  });

  it("新建集合：把选中的订阅者一起保存", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("gateway-maintenance");

    await user.type(screen.getByLabelText("集合 key"), "cluster-keys");
    await user.click(screen.getByRole("button", { name: "wist-hub" }));
    await user.click(screen.getByRole("button", { name: "新建集合" }));

    await waitFor(() => {
      expect(mockedUpsert).toHaveBeenCalledWith("cluster-keys", ["wist-hub"], "");
    });
  });

  it("拉取集合定义，并按定义预填集合与订阅者", async () => {
    mockedSchemas.mockResolvedValue(
      schemas({
        sources: [
          {
            peer: "wist-center",
            revision: "a".repeat(64),
            fetched_at: 1_797_000_000,
            generated_at: 1_797_000_000,
            collections: 1,
            supported: true,
          },
        ],
        collections: [
          {
            key: "gateway-maintenance",
            display_name: "网关维护码",
            items: ["gw-001", "gw-002"],
            declared_by: ["wist-center"],
            conflict: null,
            exists: false,
            subscribers: [],
            missing_subscribers: [],
            active_items: 0,
            pending_items: [
              { key: "gw-001", deleted: false },
              { key: "gw-002", deleted: false },
            ],
          },
        ],
      }),
    );
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByText("网关维护码")).toBeInTheDocument();
    expect(screen.getByText("已填 0 / 共 2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "拉取定义" }));
    await waitFor(() => {
      expect(mockedPullSchema).toHaveBeenCalledWith("wist-center");
    });

    await user.click(screen.getByRole("button", { name: "按定义创建" }));
    expect(screen.getByLabelText("集合 key")).toHaveValue("gateway-maintenance");
    expect(screen.getByLabelText("集合 key")).toHaveAttribute("readonly");

    await user.click(screen.getByRole("button", { name: "新建集合" }));
    await waitFor(() => {
      expect(mockedUpsert).toHaveBeenCalledWith(
        "gateway-maintenance",
        ["wist-center"],
        "网关维护码",
      );
    });
  });

  it("没有公钥且订阅者在线时提示版本或秘密存储问题", async () => {
    mockedKeys.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("gateway-maintenance");

    await user.click(screen.getByRole("button", { name: "查看公钥" }));
    expect(
      await screen.findByText(/订阅者在线但未上报公钥/),
    ).toBeInTheDocument();
  });

  it("没有公钥且订阅者未在线时提示上线后自动登记", async () => {
    mockedKeys.mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage(vi.fn(), [
      makePeer({ name: "wist-hub" }),
      makePeer({ name: "wist-center", health: "down" }),
    ]);
    await screen.findByText("gateway-maintenance");

    await user.click(screen.getByRole("button", { name: "查看公钥" }));
    expect(
      await screen.findByText(/未上报公钥（订阅者上线后自动登记）/),
    ).toBeInTheDocument();
  });

  it("定义冲突与订阅者不一致会给出明确警告，并阻止按冲突定义创建", async () => {
    mockedSchemas.mockResolvedValue(
      schemas({
        sources: [
          {
            peer: "wist-center",
            revision: "a".repeat(64),
            fetched_at: 1_797_000_000,
            generated_at: 1_797_000_000,
            collections: 2,
            supported: true,
          },
        ],
        collections: [
          {
            key: "gateway-maintenance",
            display_name: "网关维护码",
            items: ["gw-001"],
            declared_by: ["wist-center", "wist-hub"],
            conflict: "declarations from wist-center, wist-hub disagree on collection",
            exists: false,
            subscribers: [],
            missing_subscribers: [],
            active_items: 0,
            pending_items: [{ key: "gw-001", deleted: false }],
          },
          {
            key: "existing",
            display_name: "已建集合",
            items: ["a", "b"],
            declared_by: ["wist-center"],
            conflict: null,
            exists: true,
            subscribers: ["other-peer"],
            missing_subscribers: ["wist-center"],
            active_items: 1,
            pending_items: [{ key: "b", deleted: false }],
          },
        ],
      }),
    );
    const user = userEvent.setup();
    renderPage();

    expect(
      await screen.findByText(/declarations from wist-center, wist-hub disagree/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/订阅者不一致：缺少 wist-center/),
    ).toBeInTheDocument();
    expect(screen.getByText("已填 1 / 共 2")).toBeInTheDocument();

    const createButton = screen.getByRole("button", { name: "按定义创建" });
    expect(createButton).toBeDisabled();
    await user.click(createButton);
    expect(screen.getByLabelText("集合 key")).toHaveValue("");
  });

  it("删除集合需要输入集合名确认", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("gateway-maintenance");

    await user.click(screen.getByRole("button", { name: "删除" }));
    const confirm = screen.getByRole("button", { name: "确认删除" });
    expect(confirm).toBeDisabled();

    await user.type(screen.getByLabelText(/输入.*确认/), "gateway-maintenance");
    expect(confirm).toBeEnabled();
    await user.click(confirm);

    await waitFor(() => {
      expect(mockedDeleteCollection).toHaveBeenCalledWith("gateway-maintenance");
    });
  });
});
