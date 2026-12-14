import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import type { IBoardClient } from "../src/board/client";
import { BoardHttpError } from "../src/board/errors";
import { callTool, toolDefinitions } from "../src/mcp/tools";
import { errorMessage } from "../src/mcp/server";

const fixture = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "b",
    objects: {
      sec: { id: "sec", kind: "section", text: "[T3] p", color: "#eee" },
      s1: { id: "s1", kind: "sticky", text: "[todo] one", color: "y" },
      run: { id: "run", kind: "sticky", text: "RUN abcd1234", color: "g" },
    },
    connectors: [],
    sizes: {
      sec: { width: 500, height: 500 },
      s1: { width: 100, height: 40 },
      run: { width: 100, height: 40 },
    },
    order: ["sec", "s1", "run"],
    groups: [],
  },
  positions: {
    sec: { x: 0, y: 0 },
    s1: { x: 10, y: 10 },
    run: { x: 10, y: 200 },
  },
});

const fakeBoard = () => {
  const current = { value: fixture() };
  const board: IBoardClient = {
    read: async () => ({ snapshot: current.value, rev: 5 }),
    write: async (_docId, mutate) => {
      current.value = mutate(current.value);
      return { rev: 6, snapshot: current.value };
    },
  };
  return board;
};

describe("mcp tools", () => {
  it("exposes the board tool set", () => {
    const names = toolDefinitions().map(tool => tool.name);
    assert.deepEqual(names, [
      "board_guide",
      "board_plan_read",
      "board_outline",
      "board_draw",
      "board_diagram",
      "board_connect",
      "board_align",
      "board_patch_parts",
      "board_delete_parts",
      "board_layout",
      "board_validate",
      "board_issue_status",
      "board_blocks_apply",
      "board_clear",
      "board_job_ack",
      "board_job_progress",
      "board_job_complete",
      "board_job_cancel",
      "board_block_status",
      "board_proposal_status",
      "board_set_status",
      "board_set_code_refs",
 "board_create_sections",
 "board_split_sections",
 "board_tabs_list",
 "board_tab_context",
 "board_tab_activate",
 "template_list",
 "template_get",
 "template_preview",
 "template_instantiate",
 "decision_list",
 "decision_get",
 "decision_record",
 "board_tab_memory_update",
 "board_lease_acquire",
 "board_lease_renew",
 "board_lease_release",
 "board_lease_list",
 "board_approval_list",
 "board_approval_resolve",
 "board_identity",
 "board_actions_list",
 "board_action_get",
 "board_action_undo",
 "board_unsplit_tabs",
 "board_auto_split_tabs",
      "board_open_workflow",
      "board_workflow_create",
      "board_workflows_list",
 "integration_list",
 "integration_get",
 "integration_mapping_list",
 "integration_sync_status",
 "integration_connect_url",
 "integration_disconnect",
 "integration_create_issue",
 "integration_link_issue",
 "integration_sync_issue",
 "integration_publish_report",
 "integration_notify",
 "board_widget_create",
 "board_widget_update",
 "board_widget_get",
 "board_widget_insert_rows",
 "board_widget_set_source",
 "board_widget_export",
 "library_list",
 "library_get",
 "library_insert",
 "library_create_from_selection",
 "library_delete",
 "board_present_start",
 "board_present_stop",
 "board_present_focus",
 "board_follow",
      "board_focus_create",
      "board_focus_get",
      "board_focus_close",
      "board_scope_outline",
      "board_scope_validate",
      "board_scope_patch",
      "code_context",
      "board_expand_block",
      "board_collapse_block",
      "board_children",
 "analysis_start",
 "analysis_findings",
 "analysis_apply",
 "analysis_apply_refs",
 "analysis_diff",
 "analysis_cancel",
 "board_code_resolve",
 "business_rule_compare",
 "test_coverage",
 "business_rule_list",
 "business_rule_extract",
 "business_rule_approve",
 "business_rule_dismiss",
 "business_rule_reopen",
 "business_rule_run",
 "test_index_refresh",
 "business_rule_generate_test",
 "business_rule_apply_test",
 "test_results",
    ]);
  });

  it("reads the plan and rejects writes without a nonce", async () => {
    const context = { board: fakeBoard(), allowWrite: true };
    const plan = (await callTool(context, "board_plan_read", {
      docId: "d",
    })) as { steps: unknown[] };
    assert.equal(plan.steps.length, 1);
    await assert.rejects(
      () =>
        callTool(context, "board_blocks_apply", {
          docId: "d",
          ops: [{ id: "x" }],
        }),
      /runNonce/,
    );
  });
});

describe("mcp write tools", () => {
  it("applies blocks when a nonce is present", async () => {
    const board = fakeBoard();
    const applied = (await callTool(
      { board, allowWrite: true },
      "board_blocks_apply",
      {
        docId: "d",
        runNonce: "abcd1234",
        ops: [{ id: "x", text: "[todo] x" }],
      },
    )) as { rev: number; applied: string[] };
    assert.equal(applied.rev, 6);
    assert.deepEqual(applied.applied, ["x"]);
  });

  it("sets status and respects the write flag", async () => {
    const board = fakeBoard();
    const notes: Array<[string, number]> = [];
    await callTool(
      {
        board,
        allowWrite: true,
        noteWrite: (docId, rev) => notes.push([docId, rev]),
      },
      "board_set_status",
      {
        docId: "d",
        stepId: "s1",
        status: "done",
      },
    );
    assert.equal(
      (await board.read("d")).snapshot?.doc.objects.s1?.text,
      "[done] one",
    );
    assert.deepEqual(notes, [["d", 6]]);
    await assert.rejects(
      () =>
        callTool({ board, allowWrite: false }, "board_set_status", {
          docId: "d",
          stepId: "s1",
          status: "todo",
        }),
      /writes disabled/,
    );
  });
});

describe("mcp draw tools", () => {
  const expression = {
    origin: { x: 0, y: 600 },
    layout: "row",
    gap: 40,
    shapes: [
      { id: "a", kind: "note", text: "1 + 1" },
      { id: "b", kind: "note", text: "= 2", color: "sticker-green" },
      { id: "c", kind: "note", text: "неверно", color: "sticker-pink" },
      { kind: "arrow", from: "a", to: "b" },
      { kind: "arrow", from: "b", to: "c" },
    ],
  };

  it("draws shapes and arrows in one write", async () => {
    const board = fakeBoard();
    const result = (await callTool({ board, allowWrite: true }, "board_draw", {
      docId: "d",
      runNonce: "abcd1234",
      ...expression,
    })) as {
      rev: number;
      objects: string[];
      arrows: string[];
      planWarning?: string;
    };
    assert.equal(result.rev, 6);
    assert.deepEqual(result.objects, ["a", "b", "c"]);
    assert.deepEqual(result.arrows, ["c-1", "c-2"]);
    assert.equal(result.planWarning, undefined);
    const snapshot = (await board.read("d")).snapshot;
    assert.equal(snapshot?.doc.connectors[0].end, "arrow");
    assert.deepEqual(snapshot?.positions.a, { x: 0, y: 600 });
  });
});

describe("mcp draw guards", () => {
  it("warns when drawing lands inside the [T3] section", async () => {
    const board = fakeBoard();
    const result = (await callTool({ board, allowWrite: true }, "board_draw", {
      docId: "d",
      runNonce: "abcd1234",
      origin: { x: 0, y: 0 },
      shapes: [{ id: "inside", kind: "note", text: "hi" }],
    })) as { planWarning?: string };
    assert.match(String(result.planWarning), /inside the \[T3\] section/);
  });

  it("refuses draws without a nonce, bad colors and disabled writes", async () => {
    const board = fakeBoard();
    const draw = (allowWrite: boolean, extra: Record<string, unknown>) => () =>
      callTool({ board, allowWrite }, "board_draw", {
        docId: "d",
        runNonce: "abcd1234",
        shapes: [{ kind: "note" }],
        ...extra,
      });
    await assert.rejects(draw(true, { runNonce: undefined }), /runNonce/);
    await assert.rejects(
      draw(true, { shapes: [{ kind: "note", color: "yellow" }] }),
      /sticker id/,
    );
    await assert.rejects(draw(false, {}), /writes disabled/);
  });

  it("clears everything or only the section, honouring keep", async () => {
    const board = fakeBoard();
    const scoped = (await callTool({ board, allowWrite: true }, "board_clear", {
      docId: "d",
      runNonce: "abcd1234",
      scope: "section",
      keep: ["s1"],
    })) as { removed: string[] };
    assert.deepEqual(scoped.removed, ["run"]);
    const all = (await callTool({ board, allowWrite: true }, "board_clear", {
      docId: "d",
      runNonce: "abcd1234",
    })) as { removed: string[] };
    assert.deepEqual(all.removed.toSorted(), ["s1", "sec"]);
    const snapshot = (await board.read("d")).snapshot;
    assert.deepEqual(snapshot?.doc.order, []);
    assert.deepEqual(snapshot?.doc.connectors, []);
  });
});

describe("error reporting", () => {
  it("surfaces the http detail on write failures", () => {
    const error = new BoardHttpError(
      "write failed with 400",
      400,
      '{"error":"bad kind"}',
    );
    assert.equal(
      errorMessage(error),
      'write failed with 400: {"error":"bad kind"}',
    );
    assert.equal(errorMessage("boom"), "boom");
  });
});

describe("expansion tools", () => {
  it("expands and collapses child blocks", async () => {
    const board = fakeBoard();
    await callTool({ board, allowWrite: true }, "board_expand_block", {
      docId: "d",
      parentId: "s1",
      level: 1,
      children: [
        { id: "child-a", text: "child a" },
        { id: "child-b", text: "child b" },
      ],
    });
    const children = (await callTool({ board, allowWrite: true }, "board_children", {
      docId: "d",
      parentId: "s1",
    })) as { childIds: string[] };
    assert.deepEqual(children.childIds, ["child-a", "child-b"]);
    await callTool({ board, allowWrite: true }, "board_collapse_block", {
      docId: "d",
      parentId: "s1",
      collapsed: true,
    });
    const snap = (await board.read("d")).snapshot!;
    assert.equal(snap.doc.objects["child-a"]?.hidden, true);
  });
});
