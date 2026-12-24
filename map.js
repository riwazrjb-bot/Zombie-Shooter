// Zombie Survival bunker map and collision helpers.

const MAP_WIDTH = 640;
const MAP_HEIGHT = 480;
const PLAYER_RADIUS = 12;
const ZOMBIE_RADIUS = 12;

const walls = [
    { x: 0, y: 0, width: 640, height: 20 },
    { x: 0, y: 460, width: 640, height: 20 },
    { x: 0, y: 20, width: 20, height: 440 },
    { x: 620, y: 20, width: 20, height: 440 },
    { x: 20, y: 160, width: 200, height: 20 },
    { x: 280, y: 160, width: 80, height: 20 },
    { x: 360, y: 20, width: 20, height: 160 },
    { x: 360, y: 240, width: 20, height: 220 },
    { x: 380, y: 300, width: 100, height: 20 },
    { x: 540, y: 300, width: 80, height: 20 }
];

const obstacles = [
    { x: 60, y: 60, width: 40, height: 40 },
    { x: 100, y: 60, width: 40, height: 40 },
    { x: 480, y: 60, width: 40, height: 40 },
    { x: 520, y: 60, width: 40, height: 40 },
    { x: 60, y: 380, width: 40, height: 40 },
    { x: 540, y: 380, width: 40, height: 40 }
];

const playerSpawns = [
    { x: 160, y: 240 }, { x: 200, y: 240 },
    { x: 160, y: 280 }, { x: 200, y: 280 }
];

const zombieSpawns = [
    { x: 40, y: 40 }, { x: 600, y: 40 },
    { x: 40, y: 440 }, { x: 600, y: 440 }
];

function intersects(x, y, radius, object) {
    const closestX = Math.max(object.x, Math.min(x, object.x + object.width));
    const closestY = Math.max(object.y, Math.min(y, object.y + object.height));
    const dx = x - closestX;
    const dy = y - closestY;
    return dx * dx + dy * dy < radius * radius;
}

function canMove(x, y, radius = PLAYER_RADIUS) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    if (x - radius < 0 || y - radius < 0 || x + radius > MAP_WIDTH || y + radius > MAP_HEIGHT) return false;
    for (const wall of walls) if (intersects(x, y, radius, wall)) return false;
    for (const obstacle of obstacles) if (intersects(x, y, radius, obstacle)) return false;
    return true;
}

function getPlayerSpawn(index) {
    const spawn = playerSpawns[index % playerSpawns.length];
    return { x: spawn.x, y: spawn.y };
}

function getZombieSpawn() {
    return { ...zombieSpawns[Math.floor(Math.random() * zombieSpawns.length)] };
}

function getMapData() {
    return {
        width: MAP_WIDTH,
        height: MAP_HEIGHT,
        walls,
        obstacles,
        zombieSpawns
    };
}

module.exports = {
    MAP_WIDTH,
    MAP_HEIGHT,
    PLAYER_RADIUS,
    ZOMBIE_RADIUS,
    walls,
    obstacles,
    playerSpawns,
    zombieSpawns,
    canMove,
    getPlayerSpawn,
    getZombieSpawn,
    getMapData
};
