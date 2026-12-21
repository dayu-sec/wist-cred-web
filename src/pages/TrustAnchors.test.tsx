import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TrustAnchorsView } from "../api";
import TrustAnchors from "./TrustAnchors";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    getTrustAnchor: vi.fn(),
    setTrustAnchorEnabled: vi.fn(),
  };
});

import { getTrustAnchor, setTrustAnchorEnabled } from "../api";
import { makeAnchor } from "../test/fixtures";

const mockedGetTrustAnchor = vi.mocked(getTrustAnchor);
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
});
