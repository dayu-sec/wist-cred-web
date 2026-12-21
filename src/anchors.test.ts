import { describe, expect, it } from "vitest";

import {
  anchorExpiryText,
  anchorKindLabel,
  anchorScopeText,
  anchorSourceLabel,
  anchorStatus,
} from "./anchors";
import { makeAnchor } from "./test/fixtures";

describe("anchors 文案与状态口径", () => {
  it("来源/类型按约定翻译（未知值原样返回）", () => {
    expect(anchorSourceLabel("peer")).toBe("系统上报");
    expect(anchorSourceLabel("cred-issued")).toBe("cred 签发");
    expect(anchorSourceLabel("manual")).toBe("管理员登记");
    expect(anchorSourceLabel("weird")).toBe("weird");
    expect(anchorSourceLabel("")).toBe("—");

    expect(anchorKindLabel("ca")).toBe("CA 证书");
    expect(anchorKindLabel("leaf")).toBe("叶子证书");
    expect(anchorKindLabel("other")).toBe("other");
  });

  it("状态优先级：过期 > 候选未启用 > 已启用", () => {
    expect(anchorStatus(makeAnchor({ enabled: true }))).toEqual({
      label: "已启用",
      className: "state active",
    });
    expect(anchorStatus(makeAnchor({ enabled: false }))).toEqual({
      label: "候选（未启用）",
      className: "state expired",
    });
    // 已过期即便 enabled=true 也显示已过期。
    expect(anchorStatus(makeAnchor({ enabled: true, expired: true }))).toEqual({
      label: "已过期",
      className: "state expired",
    });
  });

  it("作用域：有 hosts 列主机，空 hosts 说明整服务", () => {
    expect(anchorScopeText(makeAnchor({ hosts: ["hub.local", "hub.internal"] }))).toBe(
      "hub.local, hub.internal",
    );
    expect(anchorScopeText(makeAnchor({ hosts: [] }))).toBe("整服务（不限主机）");
  });

  it("到期文案：未过期带剩余天数，已过期不再说剩余", () => {
    const active = anchorExpiryText(makeAnchor({ days_until_expiry: 30 }));
    expect(active).toContain("剩余 30 天");

    const expired = anchorExpiryText(makeAnchor({ expired: true, days_until_expiry: -5 }));
    expect(expired).not.toContain("剩余");
    expect(expired).not.toBe("—");
  });

  it("不可解析的 not_after 原样回显，不编时间", () => {
    expect(anchorExpiryText(makeAnchor({ not_after: "not-a-date", expired: true }))).toBe(
      "not-a-date",
    );
  });
});
