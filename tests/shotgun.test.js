"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const GameState = require("../gameState");

function makeShotgunGame() {
    const game = new GameState();
    game.addPlayer("p1", "Player");
    game.startGame();
    const player = game.players.get("p1");
    game.equipWeapon(player, "shotgun");
    player.lastShotAt = 0;
    return { game, player };
}

test("one shotgun trigger creates five spread pellets and spends one shell", () => {
    const { game, player } = makeShotgunGame();
    const ammoBefore = player.ammo;
    assert.equal(ammoBefore, 12);
    assert.equal(player.reserveAmmo, 72);
    game.shoot(player.id, player.x + 100, player.y);

    const pellets = [...game.bullets.values()];
    assert.equal(pellets.length, 5);
    assert.equal(new Set(pellets.map(pellet => pellet.id)).size, 5);
    assert.equal(player.ammo, ammoBefore - 1);
    assert.deepEqual(pellets.map(p => Math.round(Math.atan2(p.vy, p.vx) * 180 / Math.PI)), [-12, -6, 0, 6, 12]);
    assert.ok(pellets.every(p => p.damage === 40 && p.isPellet));

    game.shoot(player.id, player.x + 100, player.y);
    assert.equal(game.bullets.size, 5, "cooldown blocks another spread");
    assert.equal(player.ammo, ammoBefore - 1);
    player.lastShotAt = Date.now() - 501;
    game.shoot(player.id, player.x + 100, player.y);
    assert.equal(game.bullets.size, 10, "the shorter cooldown permits the next spread");
    assert.equal(player.ammo, ammoBefore - 2);
});

test("five shotgun pellets deal up to 200 damage and award one kill reward", () => {
    const { game, player } = makeShotgunGame();
    const zombieId = 991;
    game.zombies.set(zombieId, {
        id: zombieId, x: player.x + 30, y: player.y,
        health: 250, maxHealth: 250
    });
    game.shoot(player.id, player.x + 100, player.y);
    game.updateBullets(Date.now(), 0.1);
    assert.equal(game.zombies.get(zombieId).health, 50);
    game.zombies.delete(zombieId);

    const secondZombieId = 992;
    game.zombies.set(secondZombieId, {
        id: secondZombieId, x: player.x + 170, y: player.y + 36,
        health: 75, maxHealth: 75
    });
    player.lastShotAt = Date.now() - 501;
    game.shoot(player.id, player.x + 100, player.y);
    game.updateBullets(Date.now(), 0.4);
    assert.equal(game.zombies.get(secondZombieId).health, 35, "one outer pellet hits for 40 damage");
    player.lastShotAt = Date.now() - 501;
    game.shoot(player.id, player.x + 100, player.y);
    game.updateBullets(Date.now(), 0.4);
    assert.equal(game.zombies.has(secondZombieId), false);
    assert.equal(player.kills, 1);
    assert.equal(player.coins, 100);
});

test("empty shotgun auto-reloads and ordinary weapons still create one bullet", () => {
    const { game, player } = makeShotgunGame();
    player.ammo = 0;
    player.inventory.shotgun.ammo = 0;
    game.shoot(player.id, player.x + 100, player.y);
    assert.equal(player.reloading, true);
    assert.equal(game.bullets.size, 0);

    const pistolGame = new GameState();
    pistolGame.addPlayer("p2", "Player 2");
    pistolGame.startGame();
    const pistol = pistolGame.players.get("p2");
    pistol.lastShotAt = 0;
    pistolGame.shoot(pistol.id, pistol.x + 100, pistol.y);
    assert.equal(pistolGame.bullets.size, 1);
    assert.equal([...pistolGame.bullets.values()][0].damage, 25);
});
