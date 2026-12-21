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
    setPeerEndpoint: vi.fn(),
    setTrustAnchorEnabled: vi.fn(),
  };
});

import { getTrustAnchor, setTrustAnchorEnabled } from "../api";
import { makeAnchor, makePeer } from "../test/fixtures";

const mockedGetTrustAnchor = vi.mocked(getTrustAnchor);
const mockedSetTrustAnchorEnabled = vi.mocked(setTrustAnchorEnabled);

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
});

describe("Systems 页按系统展开公钥", () => {
  it("有公钥的系统显示数量入口，没有的显示未上传", () => {
    renderSystems();
    expect(screen.getByText("查看公钥（2 把）")).toBeInTheDocument();
    expect(screen.getByText("未上传公钥")).toBeInTheDocument();
  });

  it("信任锚尚未加载完时显示加载中，而不是未上传", () => {
    renderSystems({ trustAnchors: null });
    expect(screen.getAllByText("公钥加载中…")).toHaveLength(2);
    expect(screen.queryByText("未上传公钥")).not.toBeInTheDocument();
  });

  it("展开后列出该系统的公钥信息（类型/来源/上传者/状态/指纹）", async () => {
    const user = userEvent.setup();
    renderSystems();

    await user.click(screen.getByRole("button", { name: "查看公钥（2 把）" }));

    expect(screen.getByText("wist-hub-leaf")).toBeInTheDocument();
    expect(screen.getByText("wist-hub-ca")).toBeInTheDocument();
    expect(screen.getByText("候选（未启用）")).toBeInTheDocument();
    expect(screen.getByText("已启用")).toBeInTheDocument();
    expect(screen.getByText(/peer:wist-hub/)).toBeInTheDocument();
    expect(screen.getByText(/cred-enroll/)).toBeInTheDocument();
    expect(screen.getAllByText(/sha256 a{64}/)).toHaveLength(2);
  });

  it("点「展开公钥」按需拉详情并显示 PEM", async () => {
    const user = userEvent.setup();
    renderSystems();
    await user.click(screen.getByRole("button", { name: "查看公钥（2 把）" }));

    await user.click(screen.getAllByRole("button", { name: "展开公钥" })[0]);

    expect(mockedGetTrustAnchor).toHaveBeenCalledWith("wist-hub-leaf");
    expect(await screen.findByText(/BEGIN CERTIFICATE/)).toBeInTheDocument();
  });

  it("在系统行内启用/停用公钥会调用接口并刷新信任锚列表", async () => {
    const user = userEvent.setup();
    const onReloadAnchors = vi.fn();
    renderSystems({ onReloadAnchors });
    await user.click(screen.getByRole("button", { name: "查看公钥（2 把）" }));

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
    await user.click(screen.getByRole("button", { name: "查看公钥（2 把）" }));

    await user.click(screen.getByRole("button", { name: "启用" }));

    expect(await screen.findByText("boom")).toBeInTheDocument();
  });

  it("信任锚加载错误会显示在页面里", () => {
    renderSystems({ anchorsError: "拉取信任锚失败" });
    expect(screen.getByText("拉取信任锚失败")).toBeInTheDocument();
  });
});
