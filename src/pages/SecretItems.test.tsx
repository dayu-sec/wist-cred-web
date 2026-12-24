import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SecretCollection, SecretItem, SecretItemsView } from "../api";
import SecretItems from "./SecretItems";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    deleteSecretItem: vi.fn(),
    listSecretCollections: vi.fn(),
    listSecretItems: vi.fn(),
    putSecretItem: vi.fn(),
    redeliverSecretItem: vi.fn(),
  };
});

import {
  deleteSecretItem,
  listSecretCollections,
  listSecretItems,
  putSecretItem,
  redeliverSecretItem,
} from "../api";

const mockedCollections = vi.mocked(listSecretCollections);
const mockedItems = vi.mocked(listSecretItems);
const mockedPut = vi.mocked(putSecretItem);
const mockedRedeliver = vi.mocked(redeliverSecretItem);
const mockedDeleteItem = vi.mocked(deleteSecretItem);

function collection(overrides: Partial<SecretCollection> = {}): SecretCollection {
  return {
    name: "gateway-maintenance",
    subscribers: ["stack-dev-peer"],
    created_at: 1_797_000_000,
    updated_at: 1_797_000_100,
    items: 1,
    ...overrides,
  };
}

function view(overrides: Partial<SecretItemsView> = {}): SecretItemsView {
  return {
    collection: "gateway-maintenance",
    display_name: "网关维护码",
    declared: true,
    declared_by: ["wist-center"],
    conflict: null,
    items: [item()],
    pending: [],
    undeclared: [],
    ...overrides,
  };
}

function item(overrides: Partial<SecretItem> = {}): SecretItem {
  return {
    collection: "gateway-maintenance",
    key: "X4",
    revision: 1,
    cek_id: "0123456789abcdef0123456789abcdef",
    updated_at: 1_797_000_100,
    updated_by: "admin:abcdef",
    subscribers: ["stack-dev-peer"],
    deliveries: {
      "stack-dev-peer": { delivered: true, last_error: null, updated_at: 1_797_000_100 },
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedCollections.mockResolvedValue([collection()]);
  mockedItems.mockResolvedValue(view());
  mockedPut.mockResolvedValue({
    item: item({ revision: 2 }),
    deliveries: [{ subscriber: "stack-dev-peer", delivered: true }],
  });
  mockedRedeliver.mockResolvedValue({
    item: item(),
    deliveries: [{ subscriber: "stack-dev-peer", delivered: true }],
  });
  mockedDeleteItem.mockResolvedValue({
    deleted: true,
    collection: "gateway-maintenance",
    key: "X4",
    revision: 2,
    deliveries: [{ subscriber: "stack-dev-peer", delivered: true }],
  });
});

function renderPage(initialCollection?: string | null, onGoCollections = vi.fn()) {
  render(
    <SecretItems
      initialCollection={initialCollection}
      onGoCollections={onGoCollections}
    />,
  );
  return { onGoCollections };
}

describe("SecretItems 页", () => {
  it("默认选中第一个集合，展示条目与投递状态", async () => {
    renderPage();

    expect(await screen.findByText("X4")).toBeInTheDocument();
    expect(mockedItems).toHaveBeenCalledWith("gateway-maintenance");
    expect(screen.getByText(/#1/)).toBeInTheDocument();
    expect(screen.getByText(/stack-dev-peer：已送达/)).toBeInTheDocument();
  });

  it("点击集合 TAB 切换集合并加载对应条目", async () => {
    const user = userEvent.setup();
    mockedCollections.mockResolvedValue([
      collection(),
      collection({ name: "abc", subscribers: ["wist-center"], items: 0 }),
    ]);
    mockedItems.mockImplementation(async (name) =>
      name === "abc"
        ? view({ collection: "abc", items: [], declared: false, declared_by: [] })
        : view(),
    );
    renderPage();
    await screen.findByText("X4");

    await user.click(screen.getByRole("tab", { name: /abc/ }));

    await waitFor(() => {
      expect(mockedItems).toHaveBeenCalledWith("abc");
    });
    expect(screen.getByText(/这个集合还没有条目/)).toBeInTheDocument();
  });

  it("展示定义表声明的待填值条目，点「填值」会预填条目名", async () => {
    const user = userEvent.setup();
    mockedItems.mockResolvedValue(
      view({
        pending: [
          { key: "gw-002", deleted: false },
          { key: "gw-003", deleted: true },
        ],
      }),
    );
    renderPage();

    expect(await screen.findByText("gw-002")).toBeInTheDocument();
    expect(screen.getByText("已声明未填值")).toBeInTheDocument();
    expect(screen.getByText("已声明但已删除，待重新填值")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "填值" })[0]);
    expect(screen.getByLabelText("条目名")).toHaveValue("gw-002");
  });

  it("展示定义冲突与未声明条目，但保留已有键值", async () => {
    mockedItems.mockResolvedValue(
      view({
        conflict: "declarations from wist-center, wist-hub disagree on collection",
        undeclared: ["X4"],
      }),
    );
    renderPage();

    expect(
      await screen.findByText(/declarations from wist-center, wist-hub disagree/),
    ).toBeInTheDocument();
    expect(screen.getByText("未在定义表中声明")).toBeInTheDocument();
    expect(screen.getByText("X4")).toBeInTheDocument();
  });

  it("从集合页带过来的 initialCollection 会被选中", async () => {
    mockedCollections.mockResolvedValue([
      collection({ name: "cluster-keys" }),
      collection({ name: "gateway-maintenance" }),
    ]);
    renderPage("gateway-maintenance");

    await waitFor(() => {
      expect(mockedItems).toHaveBeenCalledWith("gateway-maintenance");
    });
    expect(mockedItems).not.toHaveBeenCalledWith("cluster-keys");
  });

  it("保存条目会调用加密推送接口并显示投递结果", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("X4");

    await user.type(screen.getByLabelText("条目名"), "X5");
    await user.type(screen.getByLabelText("秘密值"), "wmg_secret");
    await user.click(screen.getByRole("button", { name: "保存并推送" }));

    await waitFor(() => {
      expect(mockedPut).toHaveBeenCalledWith("gateway-maintenance", "X5", "wmg_secret");
    });
    expect(await screen.findByText(/条目已保存并推送（revision 2）/)).toBeInTheDocument();
    expect(screen.getByText(/1 个订阅者已送达/)).toBeInTheDocument();
  });

  it("重推条目会调用 redeliver 接口", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("X4");

    await user.click(screen.getByRole("button", { name: "重推" }));

    await waitFor(() => {
      expect(mockedRedeliver).toHaveBeenCalledWith("gateway-maintenance", "X4");
    });
  });

  it("删除条目会先弹确认框再调用接口", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("X4");

    await user.click(screen.getByRole("button", { name: "删除" }));
    await user.click(screen.getByRole("button", { name: "确认删除" }));

    await waitFor(() => {
      expect(mockedDeleteItem).toHaveBeenCalledWith("gateway-maintenance", "X4");
    });
  });

  it("没有集合时提示先去资源集合页创建", async () => {
    mockedCollections.mockResolvedValue([]);
    renderPage();

    expect(
      await screen.findByText(/还没有资源集合：先到「资源订阅」页创建集合与订阅者/),
    ).toBeInTheDocument();
  });
});
