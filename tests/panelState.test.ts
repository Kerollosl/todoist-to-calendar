import { describe, expect, it } from "vitest";
import { panelBody } from "../src/core/panelState";
import type { ErrorInfo } from "../src/shared/types";

const offline: ErrorInfo = { kind: "offline", message: "You're offline." };

describe("panelBody", () => {
  it("shows placeholder rows until a view has loaded once", () => {
    expect(panelBody({ hasLoaded: false, error: null })).toEqual({ kind: "skeleton" });
  });
  it("shows the list (or its empty state) once loaded, also while refreshing", () => {
    expect(panelBody({ hasLoaded: true, error: null })).toEqual({ kind: "list" });
  });
  it("shows the error instead of a list that never loaded", () => {
    expect(panelBody({ hasLoaded: false, error: offline })).toEqual({ kind: "error", error: offline });
  });
});
