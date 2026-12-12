import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { IBoardSnapshot } from "../src/protocol/types";
import {
  detectConflicts,
  detectDrift,
  parsePlan,
  parseStatus,
  withRunNonce,
  withStatus,
} from "../src/board/plan";

const fixture = (): IBoardSnapshot => ({
  doc: {
    version: 1,
    title: "board",
    objects: {
      sec: { id: "sec", kind: "section", text: "[T3] plan", color: "#eee" },
      step1: {
        id: "step1",
        kind: "sticky",
        text: "[todo] map @api",
        color: "y",
      },
      step2: {
        id: "step2",
        kind: "sticky",
        text: "[running] wire @api",
        color: "y",
      },
      run: { id: "run", kind: "sticky", text: "RUN", color: "green" },
      far: { id: "far", kind: "sticky", text: "[todo] outside", color: "y" },
    },
    connectors: [
      {
        id: "c1",
        from: { objectId: "step1", side: "s" },
        to: { objectId: "step2", side: "n" },
        label: "then",
      },
    ],
    sizes: {
      sec: { width: 1_000, height: 1_000 },
      step1: { width: 200, height: 40 },
      step2: { width: 200, height: 40 },
      run: { width: 100, height: 40 },
      far: { width: 200, height: 40 },
    },
    order: ["sec", "step1", "step2", "run", "far"],
    groups: [],
  },
  positions: {
    sec: { x: 0, y: 0 },
    step1: { x: 20, y: 20 },
    step2: { x: 20, y: 120 },
    run: { x: 20, y: 300 },
    far: { x: 5_000, y: 5_000 },
  },
});

describe("plan parsing", () => {
  it("reads steps, edges and run from the section", () => {
    const plan = parsePlan(fixture(), 9);
    assert.equal(plan.sectionId, "sec");
    assert.equal(plan.rev, 9);
    assert.deepEqual(
      plan.steps.map(step => [step.id, step.status]),
      [
        ["step1", "todo"],
        ["step2", "running"],
      ],
    );
    assert.equal(plan.edges.length, 1);
    assert.equal(plan.edges[0]?.label, "then");
    assert.deepEqual(plan.run, { objectId: "run", nonce: null });
  });

  it("ignores objects outside the section and boards without one", () => {
    const plan = parsePlan(fixture());
    assert.ok(!plan.steps.some(step => step.id === "far"));
    const empty = parsePlan({
      ...fixture(),
      doc: { ...fixture().doc, objects: {}, order: [] },
      positions: {},
    });
    assert.equal(empty.sectionId, null);
    assert.deepEqual(empty.steps, []);
  });

  it("parses a stamped nonce and unknown prefixes", () => {
    const plan = parsePlan(fixture());
    assert.equal(plan.run?.nonce, null);
    const stamped = { ...fixture() };
    stamped.doc.objects.run = {
      ...stamped.doc.objects.run!,
      text: "RUN abcd1234",
    };
    assert.equal(parsePlan(stamped).run?.nonce, "abcd1234");
    assert.deepEqual(parseStatus("[weird] keep"), {
      status: "todo",
      label: "[weird] keep",
    });
  });
});

describe("plan mutations and conflicts", () => {
  it("rewrites status without touching the label", () => {
    const next = withStatus(fixture(), "step1", "done");
    assert.equal(next.doc.objects.step1?.text, "[done] map @api");
    assert.equal(
      withStatus(fixture(), "missing", "done").doc.objects.step1?.text,
      "[todo] map @api",
    );
  });

  it("stamps the run nonce", () => {
    const next = withRunNonce(fixture(), "run", "deadbeef");
    assert.equal(next.doc.objects.run?.text, "RUN deadbeef");
  });

  it("detects duplicate resources and blocked dependencies", () => {
    const snapshot = fixture();
    snapshot.doc.objects.step2 = {
      ...snapshot.doc.objects.step2!,
      text: "[running] wire @api now",
    };
    const conflicts = detectConflicts(parsePlan(snapshot));
    assert.deepEqual(
      conflicts.map(conflict => conflict.kind),
      ["C1"],
    );
    const blocked = withStatus(snapshot, "step1", "blocked");
    const c2 = detectConflicts(parsePlan(blocked));
    assert.ok(c2.some(conflict => conflict.kind === "C2"));
  });

  it("reports drift against the run base", () => {
    const base = parsePlan(fixture());
    const edited = { ...fixture() };
    edited.doc.objects.step1 = {
      ...edited.doc.objects.step1!,
      text: "[done] map @api and db",
    };
    const removed = { ...fixture() };
    delete removed.doc.objects.step2;
    removed.doc.order = removed.doc.order.filter(id => id !== "step2");
    assert.deepEqual(detectDrift(base, parsePlan(edited)), ["step1"]);
    assert.deepEqual(detectDrift(base, parsePlan(removed)), ["step2"]);
  });
});
