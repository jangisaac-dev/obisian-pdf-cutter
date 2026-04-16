"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      FuzzySuggestModal: EmptyClass,
      loadPdfJs: async () => null,
      MarkdownView: EmptyClass,
      Modal: EmptyClass,
      Notice: EmptyClass,
      Platform: { isMacOS: false },
      Plugin: EmptyClass,
      PluginSettingTab: EmptyClass,
      Setting: EmptyClass
    };
  }

  return originalLoad(request, parent, isMain);
};

const pluginModule = require("../main.js");
const {
  DEFAULT_PARALLEL_RENDER_COUNT,
  mapWithConcurrency,
  normalizeParallelRenderCount,
  reserveUniquePaths
} = pluginModule.__test__;

test("reserveUniquePaths keeps page order while avoiding existing and reserved collisions", () => {
  const existingPaths = new Set([
    "slides/deck/page-001.png",
    "slides/deck/page-002.png",
    "slides/deck/page-002 1.png"
  ]);

  const reserved = reserveUniquePaths(
    [
      { pageNumber: 1, requestedPath: "slides/deck/page-001.png" },
      { pageNumber: 2, requestedPath: "slides/deck/page-002.png" },
      { pageNumber: 3, requestedPath: "slides/deck/page-002.png" }
    ],
    (candidate) => existingPaths.has(candidate)
  );

  assert.deepEqual(
    reserved.map((entry) => ({ pageNumber: entry.pageNumber, savePath: entry.savePath })),
    [
      { pageNumber: 1, savePath: "slides/deck/page-001 1.png" },
      { pageNumber: 2, savePath: "slides/deck/page-002 2.png" },
      { pageNumber: 3, savePath: "slides/deck/page-002 3.png" }
    ]
  );
});

test("mapWithConcurrency preserves input order while running two tasks at a time", async () => {
  const running = [];
  let maxConcurrent = 0;

  const results = await mapWithConcurrency([1, 2, 3, 4], 2, async (value, index) => {
    running.push(value);
    maxConcurrent = Math.max(maxConcurrent, running.length);

    const delay = value % 2 === 0 ? 10 : 30;
    await new Promise((resolve) => setTimeout(resolve, delay));

    running.splice(running.indexOf(value), 1);
    return `${index}:${value}`;
  });

  assert.equal(maxConcurrent, 2);
  assert.deepEqual(results, ["0:1", "1:2", "2:3", "3:4"]);
});

test("normalizeParallelRenderCount defaults to two and clamps to safe bounds", () => {
  assert.equal(DEFAULT_PARALLEL_RENDER_COUNT, 2);
  assert.equal(normalizeParallelRenderCount(undefined), 2);
  assert.equal(normalizeParallelRenderCount(""), 2);
  assert.equal(normalizeParallelRenderCount("abc"), 2);
  assert.equal(normalizeParallelRenderCount(0), 1);
  assert.equal(normalizeParallelRenderCount(1), 1);
  assert.equal(normalizeParallelRenderCount("3"), 3);
  assert.equal(normalizeParallelRenderCount(8), 8);
  assert.equal(normalizeParallelRenderCount(99), 8);
});
