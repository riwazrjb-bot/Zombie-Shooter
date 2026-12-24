"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { validateClientMessage } = require("../lobby");

test("validates lobby names, codes, directions, coordinates and purchases", () => {
    assert.equal(validateClientMessage({ type: "create_lobby", name: "Squad" }), null);
    assert.equal(validateClientMessage({ type: "join_lobby", code: "ABCD23" }), null);
    assert.equal(validateClientMessage({ type: "move", direction: "left" }), null);
    assert.equal(validateClientMessage({ type: "shoot", x: 42, y: 120 }), null);
    assert.equal(validateClientMessage({ type: "shop_purchase", itemType: "mystery" }), null);
    assert.equal(validateClientMessage({ type: "skip_intermission" }), null);
});

test("rejects malformed and non-finite gameplay inputs", () => {
    assert.match(validateClientMessage({ type: "move", direction: "north" }), /direction/i);
    assert.match(validateClientMessage({ type: "aim", x: NaN, y: 1 }), /finite/i);
    assert.match(validateClientMessage({ type: "shoot", x: Infinity, y: 1 }), /finite/i);
    assert.match(validateClientMessage({ type: "join_lobby", code: "ABC-23" }), /code/i);
    assert.match(validateClientMessage({ type: "shop_purchase", itemType: "weapon", weaponId: "../../x" }), /purchase/i);
    assert.match(validateClientMessage({ type: "unexpected" }), /unknown/i);
});
