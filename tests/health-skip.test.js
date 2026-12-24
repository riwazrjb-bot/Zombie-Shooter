const { test } = require('node:test');
const assert = require('node:assert/strict');
const GameState = require('../gameState');
function setup(two = false) {
    const g = new GameState(); g.addPlayer('1','One');
    if (two) g.addPlayer('2','Two');
    g.startGame(); return g;
}
test('health pack heals two hearts, charges once, rejects full health', () => {
    const g = setup(), p = g.players.get('1');
    p.shopOpen = true; p.coins = 1000; p.health = p.hearts = 1;
    assert.equal(g.purchaseShopItem('1','health').success,true);
    assert.equal(p.health,3); assert.equal(p.hearts,3); assert.equal(p.coins,500);
    p.lastPurchaseAt = 0;
    assert.equal(g.purchaseShopItem('1','health').success,false); assert.equal(p.coins,500);
    p.health = p.hearts = 2; p.coins = 499;
    assert.equal(g.purchaseShopItem('1','health').success,false); assert.equal(p.health,2);
});
test('twentieth kill drops one heart; injured player collects once', () => {
    const g = setup(), p = g.players.get('1');
    g.totalKills = 19;
    g.zombies.set(99,{id:99,x:p.x+30,y:p.y,health:25,maxHealth:25});
    g.shoot('1',p.x+100,p.y); g.updateBullets(Date.now(),0.1);
    assert.equal(g.totalKills,20); assert.equal(g.heartDrops.size,1);
    const drop = g.heartDrops.get(99); p.x=drop.x; p.y=drop.y;
    g.updateHeartDrops(); assert.equal(g.heartDrops.size,1);
    p.health=p.hearts=1; g.updateHeartDrops();
    assert.equal(p.health,2); assert.equal(p.hearts,2); assert.equal(g.heartDrops.size,0);
    g.updateHeartDrops(); assert.equal(p.health,2);
    g.reset(); assert.equal(g.totalKills,0);
});
test('multiplayer skip requires every living player and ignores duplicate votes', () => {
    const g=setup(true); g.phase='intermission'; g.nextRoundAt=Date.now()+30000;
    const deadline=g.nextRoundAt;
    assert.equal(g.skipIntermission('spectator'),false);
    g.skipIntermission('1'); g.skipIntermission('1');
    assert.equal(g.nextRoundAt,deadline); assert.equal(g.skipVotes.size,1);
    g.skipIntermission('2'); assert.ok(g.nextRoundAt<=Date.now());
    g.startRound(Date.now()); assert.equal(g.skipVotes.size,0);
});