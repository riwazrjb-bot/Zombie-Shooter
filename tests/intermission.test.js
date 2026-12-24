"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const GameState = require("../gameState");

test("round break lasts 30 seconds and a living player can skip it", () => {
    const game = new GameState();
    game.addPlayer("p1", "Player");
    assert.equal(game.startGame(), true);
    game.spawnedThisRound = game.zombiesThisRound;
    const now = Date.now();
    game.update(now, 0.05);
    assert.equal(game.phase, "intermission");
    assert.equal(game.nextRoundAt, now + 30000);
    assert.equal(game.skipIntermission("p1"), true);
    assert.ok(game.nextRoundAt <= Date.now());
});

