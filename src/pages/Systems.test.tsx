import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OnboardingState, TrustAnchorsView } from "../api";
import Systems from "./Systems";

vi.mock("../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api")>();
  return {
    ...actual,
    createPeer: vi.fn(),
    deletePeer: vi.fn(),
    getTrustAnchor: vi.fn(),
    mintOnboardingLink: vi.fn(),
    pullPeerTrustAnchors: vi.fn(),
    setPeerEndpoint: vi.fn(),
    setTrustAnchorEnabled: vi.fn(),
  };
});

import {
  ApiError,
  getTrustAnchor,
  pullPeerTrustAnchors,
  setTrustAnchorEnabled,
} from "../api";
import { makeAnchor, makePeer } from "../test/fixtures";

const mockedGetTrustAnchor = vi.mocked(getTrustAnchor);
const mockedSetTrustAnchorEnabled = vi.mocked(setTrustAnchorEnabled);
const mockedPullPeerTrustAnchors = vi.mocked(pullPeerTrustAnchors);

const PEM = "-----BEGIN CERTIFICATE-----\nMIIB-test-pem\n-----END CERTIFICATE-----";

function boardingWith(peers: OnboardingState["peers"]): OnboardingState {
  return {
    peers,
    script_ttl_seconds: 900,
    heartbeat_seconds: 30,
    enabled: true,
    push_enabled: true,
  };
}

function renderSystems(options: {
  peers?: OnboardingState["peers"];
  trustAnchors?: TrustAnchorsView | null;
  anchorsError?: string | null;
  onReloadAnchors?: () => void | Promise<void>;
} = {}) {
  const peers = options.peers ?? [
    makePeer(),
    makePeer({
      name: "wist-ingest",
      host: "ingest.local",
      endpoint: "https://ingest.local:19303/api/v1/internal/credentials",
      roles: [],
    }),
  ];
  return render(
    <Systems
      boarding={boardingWith(peers)}
      error={null}
      credentials={[]}
      trustAnchors={
        options.trustAnchors === undefined
          ? {
              revision: 3,
              generated_at: "2026-12-21T00:00:00+00:00",
              anchors: [
                makeAnchor(),
                makeAnchor({
                  id: "wist-hub-ca",
                  kind: "ca",
                  source: "cred-issued",
                  updated_by: "cred-enroll",
                  enabled: true,
                  hosts: [],
                }),
              ],
              warnings: [],
            }
          : options.trustAnchors
      }
      anchorsError={options.anchorsError ?? null}
      onReload={vi.fn()}
      onReloadAnchors={options.onReloadAnchors ?? vi.fn()}
      onGoCredentials={vi.fn()}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetTrustAnchor.mockResolvedValue({ ...makeAnchor(), pem: PEM });
  mockedSetTrustAnchorEnabled.mockResolvedValue(makeAnchor({ enabled: true }));
  mockedPullPeerTrustAnchors.mockResolvedValue({
    peer: "wist-hub",
    anchors: 2,
    created: 1,
    changed: true,
    revision: "rev-2",
  });
});

describe("Systems 页按系统展开证书", () => {
  it("有证书的系统显示数量入口，没有的显示未上传", () => {
    renderSystems();
    expect(screen.getByText("查看证书（2 张）")).toBeInTheDocument();
    expect(screen.getByText("未上传证书")).toBeInTheDocument();
  });

  it("信任证书尚未加载完时显示加载中，而不是未上传", () => {
    renderSystems({ trustAnchors: null });
    expect(screen.getAllByText("证书加载中…")).toHaveLength(2);
    expect(screen.queryByText("未上传证书")).not.toBeInTheDocument();
  });

  it("展开后列出该系统的证书信息（类型/来源/上传者/状态/指纹）", async () => {
    const user = userEvent.setup();
    renderSystems();

    await user.click(screen.getByRole("button", { name: "查看证书（2 张）" }));

    expect(screen.getByText("wist-hub-leaf")).toBeInTheDocument();
    expect(screen.getByText("wist-hub-ca")).toBeInTheDocument();
    expect(screen.getByText("候选（未启用）")).toBeInTheDocument();
    expect(screen.getByText("已启用")).toBeInTheDocument();
    expect(screen.getByText(/peer:wist-hub/)).toBeInTheDocument();
    expect(screen.getByText(/cred-enroll/)).toBeInTheDocument();
    expect(screen.getAllByText(/sha256 a{64}/)).toHaveLength(2);
  });

  it("点「展开证书」按需拉详情并显示 PEM", async () => {
    const user = userEvent.setup();
    renderSystems();
    await user.click(screen.getByRole("button", { name: "查看证书（2 张）" }));

    await user.click(screen.getAllByRole("button", { name: "展开证书" })[0]);

    expect(mockedGetTrustAnchor).toHaveBeenCalledWith("wist-hub-leaf");
    expect(await screen.findByText(/BEGIN CERTIFICATE/)).toBeInTheDocument();
  });

  it("在系统行内启用/停用证书会调用接口并刷新信任证书列表", async () => {
    const user = userEvent.setup();
    const onReloadAnchors = vi.fn();
    renderSystems({ onReloadAnchors });
    await user.click(screen.getByRole("button", { name: "查看证书（2 张）" }));

    await user.click(screen.getByRole("button", { name: "启用" }));

    await waitFor(() => {
      expect(mockedSetTrustAnchorEnabled).toHaveBeenCalledWith("wist-hub-leaf", true);
    });
    await waitFor(() => {
      expect(onReloadAnchors).toHaveBeenCalled();
    });
  });

  it("接口报错时显示错误条且不吞掉", async () => {
    const user = userEvent.setup();
    mockedSetTrustAnchorEnabled.mockRejectedValueOnce(new Error("boom"));
    renderSystems();
    await user.click(screen.getByRole("button", { name: "查看证书（2 张）" }));

    await user.click(screen.getByRole("button", { name: "启用" }));

    expect(await screen.findByText("boom")).toBeInTheDocument();
  });

  it("信任证书加载错误会显示在页面里", () => {
    renderSystems({ anchorsError: "拉取信任证书失败" });
    expect(screen.getByText("拉取信任证书失败")).toBeInTheDocument();
  });

  it("每行可手动触发拉取，完成后刷新认证系统与信任证书", async () => {
    const user = userEvent.setup();
    const onReloadAnchors = vi.fn();
    renderSystems({ onReloadAnchors });

    await user.click(screen.getAllByRole("button", { name: "立即拉取证书" })[0]);

    await waitFor(() => {
      expect(mockedPullPeerTrustAnchors).toHaveBeenCalledWith("wist-hub");
    });
    expect(await screen.findByText(/已从 wist-hub 拉取证书：2 张/)).toBeInTheDocument();
    await waitFor(() => {
      expect(onReloadAnchors).toHaveBeenCalled();
    });
  });

  it("拉取失败时显示错误", async () => {
    const user = userEvent.setup();
    mockedPullPeerTrustAnchors.mockRejectedValueOnce(new Error("pull boom"));
    renderSystems();

    await user.click(screen.getAllByRole("button", { name: "立即拉取证书" })[0]);

    expect(await screen.findByText("pull boom")).toBeInTheDocument();
  });

  it("展示系统上次拉取状态与失败原因", () => {
    const peers = [
      makePeer({
        trust_anchors: {
          supported: true,
          remote_revision: "rev-1",
          last_applied_revision: "rev-1",
          anchors: 2,
          last_attempt_at: 1797789662,
          last_success_at: 1797789662,
          last_error: "boom",
          last_trigger: "scheduled",
        },
      }),
    ];
    renderSystems({ peers });
    const line = screen.getByText(/证书拉取失败：/);
    expect(line).toBeInTheDocument();
    expect(line.getAttribute("title")).toContain("boom");
  });

  it("对端不支持拉取端点时显示友好提示（技术细节放 title）", () => {
    const raw = "pull trust anchors from wist-hub rejected: HTTP 404";
    const peers = [
      makePeer({
        trust_anchors: {
          supported: false,
          remote_revision: null,
          last_applied_revision: null,
          anchors: 0,
          last_attempt_at: 1797789662,
          last_success_at: null,
          last_error: raw,
          last_trigger: "startup",
        },
      }),
    ];
    renderSystems({ peers });
    const line = screen.getByText(/对方系统版本较旧/);
    expect(line).toBeInTheDocument();
    expect(line.textContent).not.toContain("HTTP 404");
    expect(line.getAttribute("title")).toBe(raw);
  });

  it("手动拉取遇到旧版对端时给出友好提示", async () => {
    const user = userEvent.setup();
    mockedPullPeerTrustAnchors.mockRejectedValueOnce(
      new ApiError(
        "trust_anchors_pull_unsupported",
        "pull trust anchors from wist-hub rejected: HTTP 404",
        409,
      ),
    );
    renderSystems();

    await user.click(screen.getAllByRole("button", { name: "立即拉取证书" })[0]);

    expect(await screen.findByText(/对方系统版本较旧/)).toBeInTheDocument();
    expect(screen.queryByText(/HTTP 404/)).not.toBeInTheDocument();
  });

  it("展示上次拉取时间与数量", () => {
    const peers = [
      makePeer({
        trust_anchors: {
          supported: true,
          remote_revision: "rev-1",
          last_applied_revision: "rev-1",
          anchors: 2,
          last_attempt_at: 1797789662,
          last_success_at: 1797789662,
          last_error: null,
          last_trigger: "heartbeat",
        },
      }),
    ];
    renderSystems({ peers });
    const line = screen.getByText(/上次拉取/);
    expect(line).toBeInTheDocument();
    expect(line.textContent).toMatch(/2 张/);
  });

  it("没有收数地址的系统不能手动拉取", () => {
    const peers = [makePeer({ name: "manual-only", endpoint: null, roles: [] })];
    renderSystems({ peers });
    const buttons = screen.getAllByRole("button", { name: "立即拉取证书" });
    expect(buttons[0]).toBeDisabled();
  });
});
