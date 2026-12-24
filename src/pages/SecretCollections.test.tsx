import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SecretCollection, SecretSubscriberKey } from "../api";
import { makePeer } from "../test/fixtures";
import SecretCollections from "./SecretCollections";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    deleteSecretCollection: vi.fn(),
    listSecretCollections: vi.fn(),
    listSecretKeys: vi.fn(),
    upsertSecretCollection: vi.fn(),
  };
});

import {
  deleteSecretCollection,
  listSecretCollections,
  listSecretKeys,
  upsertSecretCollection,
} from "../api";

const mockedCollections = vi.mocked(listSecretCollections);
const mockedKeys = vi.mocked(listSecretKeys);
const mockedUpsert = vi.mocked(upsertSecretCollection);
const mockedDeleteCollection = vi.mocked(deleteSecretCollection);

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

    await user.type(screen.getByLabelText("集合名"), "cluster-keys");
    await user.click(screen.getByRole("button", { name: "wist-hub" }));
    await user.click(screen.getByRole("button", { name: "新建集合" }));

    await waitFor(() => {
      expect(mockedUpsert).toHaveBeenCalledWith("cluster-keys", ["wist-hub"]);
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
