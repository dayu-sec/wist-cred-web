import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, getTrustAnchor, pullPeerTrustAnchors, setTrustAnchorEnabled } from "../api";
import type { TrustAnchorsView } from "../api";
import TrustAnchors from "./TrustAnchors";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    getTrustAnchor: vi.fn(),
    pullPeerTrustAnchors: vi.fn(),
    setTrustAnchorEnabled: vi.fn(),
  };
});

import { makeAnchor, makePeer } from "../test/fixtures";

const mockedGetTrustAnchor = vi.mocked(getTrustAnchor);
const mockedPullPeerTrustAnchors = vi.mocked(pullPeerTrustAnchors);
const mockedSetTrustAnchorEnabled = vi.mocked(setTrustAnchorEnabled);

const PEM = "-----BEGIN CERTIFICATE-----\nMIIB-test-pem\n-----END CERTIFICATE-----";

const VIEW: TrustAnchorsView = {
  revision: 7,
  generated_at: "2026-12-21T00:00:00+00:00",
  anchors: [
    makeAnchor({
      service: "wist-ingest",
      id: "wist-ingest-leaf",
      enabled: true,
      updated_by: "peer:wist-ingest",
    }),
    makeAnchor(),
  ],
  warnings: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetTrustAnchor.mockResolvedValue({ ...makeAnchor(), pem: PEM });
  mockedSetTrustAnchorEnabled.mockResolvedValue(makeAnchor({ enabled: true }));
  mockedPullPeerTrustAnchors.mockResolvedValue({
    peer: "wist-hub",
    anchors: 2,
    created: 1,
    changed: true,
    revision: "rev-1",
  });
});

describe("TrustAnchors 页", () => {
  it("空态说明还没有信任证书", () => {
    render(
      <TrustAnchors
        view={{ revision: 0, generated_at: "", anchors: [], warnings: [] }}
        loading={false}
        error={null}
        onReload={vi.fn()}
      />,
    );
    expect(screen.getByText(/还没有信任证书/)).toBeInTheDocument();
  });

  it("列出上传的证书与所属系统、来源、上传者、状态", () => {
    render(<TrustAnchors view={VIEW} loading={false} error={null} onReload={vi.fn()} />);

    expect(screen.getByText("wist-hub-leaf")).toBeInTheDocument();
    expect(screen.getByText("wist-ingest-leaf")).toBeInTheDocument();
    // 系统列（服务名各出现一次）
    expect(screen.getByText("wist-hub")).toBeInTheDocument();
    expect(screen.getByText("wist-ingest")).toBeInTheDocument();
    expect(screen.getByText("peer:wist-hub")).toBeInTheDocument();
    expect(screen.getByText("peer:wist-ingest")).toBeInTheDocument();
    expect(screen.getByText("候选（未启用）")).toBeInTheDocument();
    expect(screen.getByText("已启用")).toBeInTheDocument();
    expect(screen.getAllByText("系统上报")).toHaveLength(2);
    // 到期列：日期与剩余天数分行展示。
    expect(screen.getAllByText("剩余 3650 天")).toHaveLength(2);
  });

  it("按系统排序展示（wist-hub 在 wist-ingest 之前）", () => {
    render(<TrustAnchors view={VIEW} loading={false} error={null} onReload={vi.fn()} />);
    const rows = screen.getAllByRole("row").slice(1); // 去掉表头
    expect(rows[0]).toHaveTextContent("wist-hub-leaf");
    expect(rows[1]).toHaveTextContent("wist-ingest-leaf");
  });

  it("展开证书时拉详情显示 PEM，再点收起", async () => {
    const user = userEvent.setup();
    render(<TrustAnchors view={VIEW} loading={false} error={null} onReload={vi.fn()} />);

    const firstRow = screen.getAllByRole("row")[1];
    const showButtons = screen.getAllByRole("button", { name: "查看证书" });
    await user.click(showButtons[0]);

    expect(mockedGetTrustAnchor).toHaveBeenCalledWith("wist-hub-leaf");
    expect(await screen.findByText(/BEGIN CERTIFICATE/)).toBeInTheDocument();
    expect(firstRow).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "收起证书" }));
    expect(screen.queryByText(/BEGIN CERTIFICATE/)).not.toBeInTheDocument();
  });

  it("启用候选证书调用接口并刷新列表", async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();
    render(<TrustAnchors view={VIEW} loading={false} error={null} onReload={onReload} />);

    await user.click(screen.getByRole("button", { name: "启用" }));

    await waitFor(() => {
      expect(mockedSetTrustAnchorEnabled).toHaveBeenCalledWith("wist-hub-leaf", true);
    });
    await waitFor(() => {
      expect(onReload).toHaveBeenCalledWith();
    });
  });

  it("停用已启用的证书", async () => {
    const user = userEvent.setup();
    render(<TrustAnchors view={VIEW} loading={false} error={null} onReload={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "停用" }));

    await waitFor(() => {
      expect(mockedSetTrustAnchorEnabled).toHaveBeenCalledWith("wist-ingest-leaf", false);
    });
  });

  it("warnings 显示在页面顶部", () => {
    render(
      <TrustAnchors
        view={{ ...VIEW, warnings: ["service wist-hub now has no enabled anchors"] }}
        loading={false}
        error={null}
        onReload={vi.fn()}
      />,
    );
    expect(screen.getByText("service wist-hub now has no enabled anchors")).toBeInTheDocument();
  });

  it("详情接口失败时在展开区显示错误", async () => {
    const user = userEvent.setup();
    mockedGetTrustAnchor.mockRejectedValueOnce(new Error("detail failed"));
    render(<TrustAnchors view={VIEW} loading={false} error={null} onReload={vi.fn()} />);

    await user.click(screen.getAllByRole("button", { name: "查看证书" })[0]);

    expect(await screen.findByText("detail failed")).toBeInTheDocument();
  });

  it("一键向各认证系统拉取证书并刷新列表", async () => {
    const user = userEvent.setup();
    const onReload = vi.fn();
    const onReloadPeers = vi.fn();
    const peers = [
      makePeer({ name: "wist-hub" }),
      makePeer({ name: "wist-ingest", endpoint: "https://ingest.local:19303/api/v1/internal/credentials" }),
      makePeer({ name: "manual-only", endpoint: null }),
    ];
    render(
      <TrustAnchors
        view={VIEW}
        loading={false}
        error={null}
        onReload={onReload}
        peers={peers}
        onReloadPeers={onReloadPeers}
      />,
    );

    await user.click(screen.getByRole("button", { name: "拉取证书" }));

    await waitFor(() => {
      expect(mockedPullPeerTrustAnchors).toHaveBeenCalledTimes(2);
    });
    expect(mockedPullPeerTrustAnchors).toHaveBeenCalledWith("wist-hub");
    expect(mockedPullPeerTrustAnchors).toHaveBeenCalledWith("wist-ingest");
    expect(mockedPullPeerTrustAnchors).not.toHaveBeenCalledWith("manual-only");
    expect(
      await screen.findByText(/已从 2 个系统拉取证书：共 4 张（新增 2 张候选，需启用）/),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(onReload).toHaveBeenCalled();
      expect(onReloadPeers).toHaveBeenCalled();
    });
  });

  it("拉取失败时显示友好提示，且不影响成功系统的汇总", async () => {
    const user = userEvent.setup();
    mockedPullPeerTrustAnchors
      .mockRejectedValueOnce(
        new ApiError(
          "trust_anchors_pull_unsupported",
          "pull trust anchors from wist-hub rejected: HTTP 404",
          409,
        ),
      )
      .mockResolvedValueOnce({
        peer: "wist-ingest",
        anchors: 1,
        created: 0,
        changed: false,
        revision: "rev-1",
      });
    const peers = [
      makePeer({ name: "wist-hub" }),
      makePeer({ name: "wist-ingest", endpoint: "https://ingest.local:19303/api/v1/internal/credentials" }),
    ];
    render(<TrustAnchors view={VIEW} loading={false} error={null} onReload={vi.fn()} peers={peers} />);

    await user.click(screen.getByRole("button", { name: "拉取证书" }));

    expect(await screen.findByText(/对方系统版本较旧/)).toBeInTheDocument();
    expect(screen.queryByText(/HTTP 404/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/已从 1 个系统拉取证书：共 1 张（无变化）/),
    ).toBeInTheDocument();
  });

  it("没有带收数地址的系统时拉取按钮禁用", () => {
    render(
      <TrustAnchors
        view={VIEW}
        loading={false}
        error={null}
        onReload={vi.fn()}
        peers={[makePeer({ name: "manual-only", endpoint: null })]}
      />,
    );
    expect(screen.getByRole("button", { name: "拉取证书" })).toBeDisabled();
  });
});
