import React from "react";
import { vi } from "vitest";

/**
 * Minimal stand in for @raycast/api that renders every prop that contains React content,
 * so view tests exercise the list items, action panels and forms for real.
 */

function plain(props: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (key === "children" || key === "actions" || key === "detail" || key === "target") continue;
    if (typeof value === "function") out[key] = "[fn]";
    else if (React.isValidElement(value)) out[key] = "[element]";
    else out[key] = value;
  }
  return out;
}

function host(name: string) {
  const Component = (props: Record<string, unknown> & { children?: React.ReactNode }) =>
    React.createElement(
      name,
      plain(props),
      props.children,
      props.actions as React.ReactNode,
      props.detail as React.ReactNode,
      props.target as React.ReactNode,
    );
  Component.displayName = name;
  return Component;
}

function withParts<T extends object>(base: T, parts: Record<string, unknown>): T & Record<string, unknown> {
  return Object.assign(base, parts);
}

const nameProxy = (): Record<string, string> =>
  new Proxy({} as Record<string, string>, { get: (_target, key) => String(key) });

export function createRaycastMock(supportPath: string, assetsPath: string) {
  const List = withParts(host("List"), {
    Item: withParts(host("List.Item"), { Detail: host("List.Item.Detail") }),
    Section: host("List.Section"),
    EmptyView: host("List.EmptyView"),
  });
  const Action = withParts(host("Action"), {
    Push: host("Action.Push"),
    CopyToClipboard: host("Action.CopyToClipboard"),
    SubmitForm: host("Action.SubmitForm"),
    Style: { Destructive: "destructive", Regular: "regular" },
  });
  const ActionPanel = withParts(host("ActionPanel"), {
    Section: host("ActionPanel.Section"),
    Submenu: host("ActionPanel.Submenu"),
  });
  const Form = withParts(host("Form"), {
    TextField: host("Form.TextField"),
    Description: host("Form.Description"),
    Checkbox: host("Form.Checkbox"),
  });

  return {
    List,
    Action,
    ActionPanel,
    Form,
    Icon: nameProxy(),
    Color: nameProxy(),
    Keyboard: {},
    Toast: { Style: { Success: "success", Failure: "failure", Animated: "animated" } },
    Alert: { ActionStyle: { Destructive: "destructive" } },
    LaunchType: { UserInitiated: "userInitiated", Background: "background" },
    showToast: vi.fn(async () => undefined),
    showHUD: vi.fn(async () => undefined),
    confirmAlert: vi.fn(async () => true),
    launchCommand: vi.fn(async () => undefined),
    updateCommandMetadata: vi.fn(async () => undefined),
    closeMainWindow: vi.fn(async () => undefined),
    useNavigation: () => ({ pop: vi.fn(), push: vi.fn() }),
    getPreferenceValues: () => ({
      alertStyle: "persistent",
      timeFormat: "12",
      homeZone: "Africa/Algiers",
      closeOnStart: true,
    }),
    environment: { supportPath, assetsPath, launchType: "userInitiated" },
  };
}
