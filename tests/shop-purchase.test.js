"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const GameState = require("../gameState");

test("weapon shop supports buying, equipping, and refilling reserve ammo", () => {
    const game = new GameState();
    game.addPlayer("test-player", "Test Player");
    assert.equal(game.startGame(), true);
    const player = game.players.get("test-player");
    player.coins = 2000;
    player.shopOpen = true;

    const bought = game.purchaseShopItem(player.id, "weapon", "smg");
    assert.equal(bought.success, true);
    assert.equal(player.weaponId, "smg");
    assert.equal(player.coins, 1250);

    const equipped = game.selectOwnedWeapon(player.id, "pistol");
    assert.equal(equipped.success, true);
    assert.equal(player.weaponId, "pistol");

    assert.equal(game.selectOwnedWeapon(player.id, "smg").success, true);
    player.reserveAmmo = 50;
    player.inventory.smg.reserveAmmo = 50;
    player.lastPurchaseAt = Date.now() - 501;
    const refill = game.purchaseShopItem(player.id, "ammo");
    assert.equal(refill.success, true);
    assert.equal(player.reserveAmmo, 180);
    assert.equal(player.coins, 1000);
});
