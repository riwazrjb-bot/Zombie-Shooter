// gameState.js - Zombie Survival M4 gameplay management

// Import map settings and collision functions
const {
    MAP_WIDTH,
    MAP_HEIGHT,
    PLAYER_RADIUS,
    ZOMBIE_RADIUS,
    canMove,
    getPlayerSpawn,
    getZombieSpawn,
    getMapData
} = require("./map");

// Import weapon configurations
const {
    getWeapon,
    getStartingWeapon,
    getMysteryWeapon,
    getWeaponStats,
    getAllWeapons,
    MYSTERY_BOX_COST,
    PACK_A_PUNCH_COST,
    AMMO_REFILL_COST
} = require("./weapons");

// ==========================================
// GAME SETTINGS
// ==========================================

// Player settings
const MAX_HEALTH = 3;
const HEALTH_PACK_COST = 500;
const HEART_DROP_INTERVAL = 20;
const PLAYER_SPEED = 5;

// Zombie settings
const ZOMBIE_DAMAGE = 1;
const ZOMBIE_ATTACK_RANGE = 28;
const ZOMBIE_ATTACK_COOLDOWN = 1000;

// Time between rounds
const INTERMISSION_TIME = 30000;

// Time between purchases
const PURCHASE_COOLDOWN = 500;
const SHOTGUN_PELLET_ANGLES = [-12, -6, 0, 6, 12].map(degrees => degrees * Math.PI / 180);

// ==========================================
// GAME STATE CLASS
// ==========================================

// Create an independent game for each lobby
class GameState {

    constructor() {

        // Store players, zombies and projectiles
        this.players = new Map();
        this.zombies = new Map();
        this.bullets = new Map();
        this.heartDrops = new Map();
        this.totalKills = 0;
        this.skipVotes = new Set();

        // Current round and game phase
        this.round = 0;
        this.phase = "waiting";

        // Track zombie spawning
        this.zombiesThisRound = 0;
        this.spawnedThisRound = 0;

        // Generate unique zombie and bullet IDs
        this.nextZombieId = 1;
        this.nextBulletId = 1;

        // Round and spawning timers
        this.nextSpawnAt = 0;
        this.nextRoundAt = 0;
    }

    // ==========================================
    // PLAYER MANAGEMENT
    // ==========================================

    // Add a player to the game
    addPlayer(id, username) {

        id = String(id);

        // Prevent duplicate players
        if (this.players.has(id)) return;

        // Limit each match to four players
        if (this.players.size >= 4) return;

        // Players must join before the match starts
        if (this.phase !== "waiting") return;

        // Find an available spawn slot
        const usedSlots = new Set(
            Array.from(this.players.values()).map(
                player => player.slot
            )
        );

        let slot = 0;

        while (usedSlots.has(slot)) {
            slot++;
        }

        const spawn = getPlayerSpawn(slot);

        // Give every new player a starting pistol
        const weapon = getStartingWeapon();

        this.players.set(id, {

            id,
            username,
            slot,

            // Player position
            x: spawn.x,
            y: spawn.y,

            // Health and survival status
            health: MAX_HEALTH,
            hearts: MAX_HEALTH,
            lastDamageAt: 0,
            alive: true,

            // Player statistics
            points: 0,
            coins: 0,
            coinsEarned: 0,
            kills: 0,

            // Current weapon information
            weaponId: weapon.id,
            upgraded: false,
            shopOpen: false,

            // Ammunition
            ammo: weapon.magazineSize,
            reserveAmmo: weapon.reserveAmmo,
            inventory: {
                [weapon.id]: {
                    ammo: weapon.magazineSize,
                    reserveAmmo: weapon.reserveAmmo,
                    upgraded: false
                }
            },

            // Aiming direction
            angle: 0,

            // Action cooldowns
            lastShotAt: 0,
            lastMoveAt: 0,
            lastPurchaseAt: 0,

            // Reload information
            reloading: false,
            reloadEndsAt: 0
        });
    }

    // Remove a disconnected player
    removePlayer(id) {

        id = String(id);

        this.players.delete(id);
        this.skipVotes.delete(id);

        // Remove bullets belonging to the disconnected player
        for (const [bulletId, bullet] of this.bullets) {

            if (bullet.ownerId === id) {

                this.bullets.delete(bulletId);
            }
        }

        // Reset the match if everyone leaves
        if (this.players.size === 0) {

            this.reset();
        }
    }

    // ==========================================
    // MATCH MANAGEMENT
    // ==========================================

    // Reset the match and player statistics
    reset() {

        this.zombies.clear();
        this.bullets.clear();
        this.heartDrops.clear();
        this.totalKills = 0;
        this.skipVotes.clear();

        this.round = 0;
        this.phase = "waiting";

        this.zombiesThisRound = 0;
        this.spawnedThisRound = 0;

        this.nextSpawnAt = 0;
        this.nextRoundAt = 0;

        this.nextZombieId = 1;
        this.nextBulletId = 1;

        for (const player of this.players.values()) {

            const spawn = getPlayerSpawn(player.slot);

            // Reset player position
            player.x = spawn.x;
            player.y = spawn.y;

            // Restore player health
            player.health = MAX_HEALTH;
            player.hearts = MAX_HEALTH;
            player.lastDamageAt = 0;
            player.alive = true;

            // Reset statistics
            player.points = 0;
            player.coins = 0;
            player.coinsEarned = 0;
            player.kills = 0;

            // Restore the starting pistol
            const weapon = getStartingWeapon();

            player.weaponId = weapon.id;
            player.upgraded = false;
            player.shopOpen = false;

            player.ammo = weapon.magazineSize;
            player.reserveAmmo = weapon.reserveAmmo;
            player.inventory = {
                [weapon.id]: {
                    ammo: weapon.magazineSize,
                    reserveAmmo: weapon.reserveAmmo,
                    upgraded: false
                }
            };

            // Reset aiming and cooldowns
            player.angle = 0;

            player.lastShotAt = 0;
            player.lastMoveAt = 0;
            player.lastPurchaseAt = 0;

            // Cancel active reloads
            player.reloading = false;
            player.reloadEndsAt = 0;
        }
    }

    // Start or restart a match
    startGame() {

        if (this.players.size === 0) {

            return false;
        }

        if (
            this.phase !== "waiting" &&
            this.phase !== "gameover"
        ) {

            return false;
        }

        this.reset();

        this.startRound(Date.now());

        return true;
    }

    // Check whether gameplay actions are allowed
    isPlaying() {

        return (
            this.phase === "active" ||
            this.phase === "intermission"
        );
    }

    skipIntermission(id) {
        const player = this.players.get(String(id));
        if (this.phase !== "intermission" || !player?.alive) return false;
        this.skipVotes.add(String(id));
        this.checkSkipVotes();
        return true;
    }

    // Advance only when every surviving player has voted.
    checkSkipVotes(now = Date.now()) {
        const living = [...this.players.values()].filter(p => p.alive);
        if (this.phase === "intermission" && living.length && living.every(p => this.skipVotes.has(p.id))) {
            this.nextRoundAt = Math.min(this.nextRoundAt, now);
        }
    }

    // Health pickups are authoritative and consumed only by injured players.
    updateHeartDrops() {
        for (const [id, drop] of this.heartDrops) {
            for (const player of this.players.values()) {
                if (!player.alive || player.health >= MAX_HEALTH) continue;
                if (Math.hypot(player.x - drop.x, player.y - drop.y) > PLAYER_RADIUS + 8) continue;
                player.health = Math.min(MAX_HEALTH, player.health + 1);
                player.hearts = player.health;
                this.heartDrops.delete(id);
                break;
            }
        }
    }

    // Start the next zombie round
    startRound(now) {
        this.skipVotes.clear();

        this.round++;

        this.phase = "active";

        // Increase the number of zombies each round
        this.zombiesThisRound = Math.min(
            30,
            1 + this.round * 2
        );

        this.spawnedThisRound = 0;

        this.nextSpawnAt = now;

        // Reward surviving players with ammunition
        if (this.round > 1) {

            for (const player of this.players.values()) {

                if (!player.alive) continue;

                const weapon = getWeaponStats(
                    player.weaponId,
                    player.upgraded
                );

                if (weapon) {

                    // Do not exceed the weapon's reserve capacity
                    player.reserveAmmo = Math.min(
                        weapon.reserveAmmo,
                        player.reserveAmmo + 24
                    );
                }
            }
        }

        console.log(`Starting Round ${this.round}`);
    }

    // ==========================================
    // PLAYER MOVEMENT
    // ==========================================

    // Move a player while checking collisions
    movePlayer(id, direction) {

        if (!this.isPlaying()) return;

        const player = this.players.get(String(id));

        if (!player || !player.alive || player.shopOpen) return;

        const directions = {

            up: [0, -1],
            down: [0, 1],
            left: [-1, 0],
            right: [1, 0]
        };

        // Reject invalid movement directions
        if (!Object.hasOwn(directions, direction)) {

            return;
        }

        const now = Date.now();

        // Prevent players from moving too quickly
        if (now - player.lastMoveAt < 40) {

            return;
        }

        player.lastMoveAt = now;

        const [dx, dy] = directions[direction];

        const newX =
            player.x + dx * PLAYER_SPEED;

        const newY =
            player.y + dy * PLAYER_SPEED;

        // Prevent movement through walls and crates
        if (canMove(newX, newY, PLAYER_RADIUS)) {

            player.x = newX;
            player.y = newY;
        }
    }

    // Update the direction the player is aiming
    aimPlayer(id, targetX, targetY) {

        const player = this.players.get(String(id));

        if (
            !this.isPlaying() ||
            !player ||
            !player.alive ||
            player.shopOpen
        ) {

            return;
        }

        if (
            !Number.isFinite(targetX) ||
            !Number.isFinite(targetY)
        ) {

            return;
        }

        player.angle = Math.atan2(
            targetY - player.y,
            targetX - player.x
        );
    }

    // ==========================================
    // SHOOTING AND PROJECTILES
    // ==========================================

    // Shoot using the currently equipped weapon
    shoot(id, targetX, targetY) {

        if (!this.isPlaying()) return;

        const player = this.players.get(String(id));

        if (!player || !player.alive || player.shopOpen) return;

        // Prevent shooting while reloading
        if (player.reloading) return;

        // Validate the aiming coordinates
        if (
            !Number.isFinite(targetX) ||
            !Number.isFinite(targetY)
        ) {

            return;
        }

        // Retrieve the weapon's current statistics
        const weapon = getWeaponStats(
            player.weaponId,
            player.upgraded
        );

        if (!weapon) return;

        const now = Date.now();

        // Enforce the weapon's firing cooldown
        if (
            now - player.lastShotAt <
            weapon.fireCooldown
        ) {

            return;
        }

        // Automatically reload an empty magazine
        if (player.ammo <= 0) {

            this.reload(id);

            return;
        }

        const dx = targetX - player.x;
        const dy = targetY - player.y;

        const distance = Math.hypot(dx, dy);

        if (
            !Number.isFinite(distance) ||
            distance === 0
        ) {

            return;
        }

        // Update the player's aiming direction
        player.angle = Math.atan2(dy, dx);

        player.lastShotAt = now;

        // Consume one round of ammunition
        player.ammo--;
        if (player.inventory?.[player.weaponId]) {
            player.inventory[player.weaponId].ammo = player.ammo;
        }

        const isShotgun = player.weaponId === "shotgun";
        const pelletAngles = isShotgun ? SHOTGUN_PELLET_ANGLES : [0];
        const pelletDamage = weapon.damage / pelletAngles.length;

        // One shell creates five independent server-controlled pellets.
        for (const spread of pelletAngles) {
            const angle = player.angle + spread;
            const bulletId = this.nextBulletId++;
            this.bullets.set(bulletId, {
                id: bulletId,
                ownerId: String(id),
                x: player.x,
                y: player.y,
                vx: Math.cos(angle) * weapon.bulletSpeed,
                vy: Math.sin(angle) * weapon.bulletSpeed,
                damage: pelletDamage,
                color: weapon.color,
                isPellet: isShotgun,
                maxRange: weapon.range,
                distanceTravelled: 0,
                createdAt: now
            });
        }
    }

    // ==========================================
    // AMMUNITION AND RELOADING
    // ==========================================

    // Reload the currently equipped weapon
    reload(id) {

        if (!this.isPlaying()) return;

        const player = this.players.get(String(id));

        if (!player || !player.alive || player.shopOpen) return;

        const weapon = getWeaponStats(
            player.weaponId,
            player.upgraded
        );

        if (!weapon) return;

        // Prevent unnecessary or duplicate reloads
        if (
            player.reloading ||
            player.ammo >= weapon.magazineSize ||
            player.reserveAmmo <= 0
        ) {

            return;
        }

        player.reloading = true;

        player.reloadEndsAt =
            Date.now() + weapon.reloadTime;
    }

    // Complete weapon reloads
    updateReloads(now) {

        for (const player of this.players.values()) {

            if (!player.alive) continue;

            if (
                player.reloading &&
                now >= player.reloadEndsAt
            ) {

                const weapon = getWeaponStats(
                    player.weaponId,
                    player.upgraded
                );

                if (!weapon) continue;

                // Calculate the ammunition needed
                const needed = Math.max(
                    0,
                    weapon.magazineSize - player.ammo
                );

                const amount = Math.min(
                    needed,
                    player.reserveAmmo
                );

                // Transfer reserve ammo into the magazine
                player.ammo += amount;
                player.reserveAmmo -= amount;
                const saved = player.inventory?.[player.weaponId];
                if (saved) {
                    saved.ammo = player.ammo;
                    saved.reserveAmmo = player.reserveAmmo;
                }

                player.reloading = false;
                player.reloadEndsAt = 0;
            }
        }
    }

    // ==========================================
    // WEAPON PURCHASING AND UPGRADES
    // ==========================================

    // Equip a new weapon
    equipWeapon(player, weaponId, upgraded = false) {

        const weapon = getWeaponStats(
            weaponId,
            upgraded
        );

        if (!weapon) return false;

        player.inventory ||= {};
        const current = player.inventory[player.weaponId];
        if (current) {
            current.ammo = player.ammo;
            current.reserveAmmo = player.reserveAmmo;
            current.upgraded = player.upgraded;
        }
        player.weaponId = weaponId;
        player.upgraded = upgraded;
        const saved = player.inventory[weaponId];
        if (saved) {
            saved.upgraded = upgraded || saved.upgraded;
            player.upgraded = saved.upgraded;
            const stats = getWeaponStats(weaponId, player.upgraded);
            player.ammo = Math.min(saved.ammo, stats.magazineSize);
            player.reserveAmmo = Math.min(saved.reserveAmmo, stats.reserveAmmo);
        } else {
            player.ammo = weapon.magazineSize;
            player.reserveAmmo = weapon.reserveAmmo;
            player.inventory[weaponId] = {
                ammo: player.ammo,
                reserveAmmo: player.reserveAmmo,
                upgraded
            };
        }

        // Cancel any previous reload
        player.reloading = false;
        player.reloadEndsAt = 0;

        // Reset the firing cooldown
        player.lastShotAt = Date.now();

        return true;
    }

    purchaseShopItem(id, itemType, weaponId) {
        const player = this.players.get(String(id));
        if (!this.isPlaying() || !player?.alive || !player.shopOpen) return { success: false, message: "You cannot use the shop." };
        const now = Date.now();
        if (now - player.lastPurchaseAt < PURCHASE_COOLDOWN) return { success: false, message: "Please wait before purchasing again." };

        let price;
        let resultMessage;
        let weapon;
        if (itemType === "weapon") {
            weapon = getWeapon(weaponId);
            if (!weapon || weapon.price == null) return { success: false, message: "This weapon is not directly available." };
            if (player.inventory?.[weaponId]) return { success: false, message: "You already own this weapon." };
            price = Number(weapon.price);
            resultMessage = `Purchased ${weapon.name}.`;
        } else if (itemType === "mystery") {
            price = MYSTERY_BOX_COST;
            weapon = getMysteryWeapon(Object.keys(player.inventory || {}));
            if (!weapon) return { success: false, message: "You already own every Mystery Box weapon." };
            resultMessage = `Mystery Box awarded: ${weapon.name}.`;
        } else if (itemType === "upgrade") {
            price = PACK_A_PUNCH_COST;
            if (player.upgraded) return { success: false, message: "Your equipped weapon is already upgraded." };
            resultMessage = "Pack-a-Punch upgrade purchased.";
        } else if (itemType === "health") {
            price = HEALTH_PACK_COST;
            if (player.health >= MAX_HEALTH) return { success: false, message: "Health is already full." };
            resultMessage = "Health pack purchased: restored up to two hearts.";
        } else if (itemType === "ammo") {
            price = AMMO_REFILL_COST;
            weapon = getWeaponStats(player.weaponId, player.upgraded);
            if (!weapon || player.reserveAmmo >= weapon.reserveAmmo) return { success: false, message: "Your reserve ammunition is already full." };
            resultMessage = "Reserve ammunition refilled.";
        } else {
            return { success: false, message: "Unknown shop item." };
        }

        if (!Number.isFinite(price) || player.coins < price) return { success: false, message: `Not enough coins. You need ${price}.` };
        if (itemType === "weapon" || itemType === "mystery") {
            this.equipWeapon(player, weapon.id);
        } else if (itemType === "upgrade") {
            this.equipWeapon(player, player.weaponId, true);
        } else if (itemType === "health") {
            player.health = Math.min(MAX_HEALTH, player.health + 2);
            player.hearts = player.health;
        } else {
            player.reserveAmmo = weapon.reserveAmmo;
            player.inventory[player.weaponId].reserveAmmo = player.reserveAmmo;
        }
        player.coins -= price;
        player.lastPurchaseAt = now;
        return {
            success: true,
            message: resultMessage,
            coins: player.coins,
            weapon: getWeaponStats(player.weaponId, player.upgraded)
        };
    }

    selectOwnedWeapon(id, weaponId) {
        const player = this.players.get(String(id));
        if (!this.isPlaying() || !player?.alive || !player.shopOpen || !player.inventory?.[weaponId]) return { success: false, message: "You do not own that weapon." };
        this.equipWeapon(player, weaponId, player.inventory[weaponId].upgraded);
        return { success: true, message: `Equipped ${getWeaponStats(weaponId, player.upgraded).name}.`, coins: player.coins };
    }

    setShopOpen(id, isOpen) {
        const player = this.players.get(String(id));
        if (!player || !player.alive || !this.isPlaying()) return false;
        player.shopOpen = Boolean(isOpen);
        return true;
    }

    // ==========================================
    // ZOMBIE SPAWNING
    // ==========================================

    // Spawn a zombie at a designated map location
    spawnZombie() {

        const spawn = getZombieSpawn();

        const id = this.nextZombieId++;

        // Increase zombie health each round
        const health =
            75 + (this.round - 1) * 15;

        this.zombies.set(id, {

            id,

            x: spawn.x,
            y: spawn.y,

            health,

            maxHealth: health,

            // Increase zombie speed each round
            speed: Math.min(
                85,
                35 + (this.round - 1) * 5
            ),

            lastAttackAt: 0,

            // Pathfinding information
            path: [],
            nextPathAt: 0
        });
    }

    // Find the closest living player
    findClosestPlayer(zombie) {

        let closest = null;

        let shortestDistance = Infinity;

        for (const player of this.players.values()) {

            // Ignore eliminated players
            if (!player.alive) continue;

            const distance = Math.hypot(
                player.x - zombie.x,
                player.y - zombie.y
            );

            if (distance < shortestDistance) {

                shortestDistance = distance;

                closest = player;
            }
        }

        return closest;
    }

    // ==========================================
    // ZOMBIE PATHFINDING
    // ==========================================

    // Find a route around walls using BFS
    findPath(startX, startY, targetX, targetY) {

        const size = 10;

        const columns = Math.floor(
            MAP_WIDTH / size
        );

        const rows = Math.floor(
            MAP_HEIGHT / size
        );

        // Find the nearest walkable grid position
        function nearestCell(x, y) {

            let best = null;

            let bestDistance = Infinity;

            for (let row = 0; row < rows; row++) {

                for (
                    let col = 0;
                    col < columns;
                    col++
                ) {

                    const px =
                        col * size + size / 2;

                    const py =
                        row * size + size / 2;

                    const distance = Math.hypot(
                        px - x,
                        py - y
                    );

                    if (
                        distance < bestDistance &&
                        canMove(
                            px,
                            py,
                            ZOMBIE_RADIUS
                        )
                    ) {

                        bestDistance = distance;

                        best = { col, row };
                    }
                }
            }

            return best;
        }

        const start = nearestCell(
            startX,
            startY
        );

        const target = nearestCell(
            targetX,
            targetY
        );

        if (!start || !target) return [];

        const key = cell =>
            `${cell.col},${cell.row}`;

        const queue = [start];

        const visited = new Set([
            key(start)
        ]);

        const previous = new Map();

        const directions = [

            [0, -1],
            [0, 1],
            [-1, 0],
            [1, 0]
        ];

        let found = false;

        // Search neighboring walkable cells
        for (let i = 0; i < queue.length; i++) {

            const current = queue[i];

            if (key(current) === key(target)) {

                found = true;

                break;
            }

            for (const [dx, dy] of directions) {

                const next = {

                    col: current.col + dx,

                    row: current.row + dy
                };

                // Prevent searching outside the map
                if (
                    next.col < 0 ||
                    next.row < 0 ||
                    next.col >= columns ||
                    next.row >= rows
                ) {

                    continue;
                }

                if (visited.has(key(next))) {

                    continue;
                }

                const x =
                    next.col * size + size / 2;

                const y =
                    next.row * size + size / 2;

                // Ignore walls and obstacles
                if (!canMove(
                    x,
                    y,
                    ZOMBIE_RADIUS
                )) {

                    continue;
                }

                visited.add(key(next));

                previous.set(
                    key(next),
                    current
                );

                queue.push(next);
            }
        }

        if (!found) return [];

        // Reconstruct the path from target to start
        const result = [];

        let current = target;

        while (current) {

            result.push({

                x: current.col * size + size / 2,

                y: current.row * size + size / 2
            });

            current = previous.get(
                key(current)
            );
        }

        return result.reverse();
    }

    // Check whether a straight route is unobstructed
    clearPath(x1, y1, x2, y2, radius) {

        const distance = Math.hypot(
            x2 - x1,
            y2 - y1
        );

        const steps = Math.max(
            1,
            Math.ceil(distance / 4)
        );

        for (let i = 1; i <= steps; i++) {

            const x =
                x1 + (x2 - x1) * i / steps;

            const y =
                y1 + (y2 - y1) * i / steps;

            if (!canMove(x, y, radius)) {

                return false;
            }
        }

        return true;
    }

    // ==========================================
    // ZOMBIE MOVEMENT AND ATTACKS
    // ==========================================

    // Move zombies toward living players
    updateZombies(now, deltaTime) {

        for (const zombie of this.zombies.values()) {

            const player =
                this.findClosestPlayer(zombie);

            if (!player) continue;

            const distance = Math.hypot(

                player.x - zombie.x,

                player.y - zombie.y
            );

            // Attack when the player is within range
            if (
                distance <= ZOMBIE_ATTACK_RANGE &&
                this.clearPath(
                    zombie.x,
                    zombie.y,
                    player.x,
                    player.y,
                    2
                )
            ) {

                // Enforce zombie attack cooldown
                if (
                    now - zombie.lastAttackAt >=
                    ZOMBIE_ATTACK_COOLDOWN
                ) {

                    zombie.lastAttackAt = now;

                    // Eliminate players with zero health
                    if (now - player.lastDamageAt >= ZOMBIE_ATTACK_COOLDOWN) {
                        player.lastDamageAt = now;
                        player.health = Math.max(0, player.health - ZOMBIE_DAMAGE);
                        player.hearts = player.health;
                    }

                if (player.health === 0) {

                        player.alive = false;
                        player.shopOpen = false;

                        player.reloading = false;

                        player.reloadEndsAt = 0;

                        console.log(
                            `${player.username} was eliminated`
                        );
                    }
                }

                continue;
            }

            let target = player;

            // Find a route if a wall blocks the zombie
            if (!this.clearPath(

                zombie.x,
                zombie.y,

                player.x,
                player.y,

                ZOMBIE_RADIUS

            )) {

                // Recalculate the path periodically
                if (now >= zombie.nextPathAt) {

                    zombie.path = this.findPath(

                        zombie.x,
                        zombie.y,

                        player.x,
                        player.y
                    );

                    zombie.nextPathAt = now + 1000;
                }

                // Remove path positions already reached
                while (

                    zombie.path.length > 0 &&

                    Math.hypot(

                        zombie.path[0].x - zombie.x,

                        zombie.path[0].y - zombie.y

                    ) < 2

                ) {

                    zombie.path.shift();
                }

                if (zombie.path.length === 0) {

                    continue;
                }

                target = zombie.path[0];

            } else {

                // Follow the player directly
                zombie.path = [];

                zombie.nextPathAt = 0;
            }

            const dx = target.x - zombie.x;

            const dy = target.y - zombie.y;

            const targetDistance = Math.hypot(
                dx,
                dy
            );

            if (targetDistance === 0) continue;

            const step = Math.min(

                zombie.speed * deltaTime,

                targetDistance
            );

            const newX =

                zombie.x +

                (dx / targetDistance) * step;

            const newY =

                zombie.y +

                (dy / targetDistance) * step;

            // Prevent zombies from walking through walls
            if (canMove(

                newX,

                newY,

                ZOMBIE_RADIUS

            )) {

                zombie.x = newX;

                zombie.y = newY;
            }
        }
    }

    // ==========================================
    // BULLET COLLISION AND DAMAGE
    // ==========================================

    // Move bullets and check for collisions
    updateBullets(now, deltaTime) {

        for (const [id, bullet] of this.bullets) {

            // Remove projectiles older than two seconds
            if (now - bullet.createdAt > 2000) {

                this.bullets.delete(id);

                continue;
            }

            const dx = bullet.vx * deltaTime;

            const dy = bullet.vy * deltaTime;

            // Use small movement steps to prevent bullets
            // from passing through walls or zombies
            const steps = Math.max(

                1,

                Math.ceil(
                    Math.hypot(dx, dy) / 4
                )
            );

            let destroyed = false;

            for (let i = 0; i < steps; i++) {

                bullet.x += dx / steps;

                bullet.y += dy / steps;
                bullet.distanceTravelled += Math.hypot(dx / steps, dy / steps);
                if (bullet.distanceTravelled >= bullet.maxRange) {
                    this.bullets.delete(id);
                    destroyed = true;
                    break;
                }

                // Remove bullets that hit walls or crates
                if (!canMove(
                    bullet.x,
                    bullet.y,
                    2
                )) {

                    this.bullets.delete(id);

                    destroyed = true;

                    break;
                }

                // Check whether a bullet hits a zombie
                for (
                    const [zombieId, zombie]
                    of this.zombies
                ) {

                    const distance = Math.hypot(

                        bullet.x - zombie.x,

                        bullet.y - zombie.y
                    );

                    if (
                        distance <= ZOMBIE_RADIUS + 2
                    ) {

                        // Apply the equipped weapon's damage
                        zombie.health = Math.max(

                            0,

                            zombie.health - bullet.damage
                        );

                        const owner = this.players.get(
                            bullet.ownerId
                        );

                        // Award points for damaging a zombie
                        // Remove eliminated zombies
                        if (zombie.health === 0) {

                            this.zombies.delete(
                                zombieId
                            );

                            // Award additional kill points
                            if (owner) {

                                owner.coins += 100;
                                owner.coinsEarned += 100;
                                owner.kills++;
                                this.totalKills++;
                                if (this.totalKills % HEART_DROP_INTERVAL === 0) {
                                    this.heartDrops.set(zombieId, { id: zombieId, x: zombie.x, y: zombie.y });
                                }
                            }
                        }

                        // Remove the projectile after impact
                        this.bullets.delete(id);

                        destroyed = true;

                        break;
                    }
                }

                if (destroyed) break;
            }
        }
    }

    // ==========================================
    // CENTRAL GAME LOOP
    // ==========================================

    // Update the entire game state
    update(now = Date.now(), deltaTime = 0.05) {

        if (!this.isPlaying()) return;

        // Reset the game when everyone leaves
        if (this.players.size === 0) {

            this.reset();

            return;
        }

        // Find all surviving players
        const livingPlayers = Array.from(

            this.players.values()

        ).filter(

            player => player.alive
        );

        // End the game if everyone is eliminated
        if (livingPlayers.length === 0) {

            this.phase = "gameover";

            this.bullets.clear();

            console.log("Game Over");

            return;
        }

        this.checkSkipVotes(now);

        // Start the next round after intermission
        if (

            this.phase === "intermission" &&

            now >= this.nextRoundAt

        ) {

            this.startRound(now);
        }

        // Spawn zombies gradually throughout the round
        if (

            this.phase === "active" &&

            this.spawnedThisRound <
            this.zombiesThisRound &&

            now >= this.nextSpawnAt

        ) {

            this.spawnZombie();

            this.spawnedThisRound++;

            // Increase the spawn rate each round
            const delay = Math.max(

                350,

                1200 - (this.round - 1) * 100
            );

            this.nextSpawnAt = now + delay;
        }

        // Update all gameplay systems
        this.updateReloads(now);

        this.updateBullets(now, deltaTime);

        this.updateZombies(now, deltaTime);
        this.updateHeartDrops();

        // Check for game over after zombie attacks
        if (
            ![...this.players.values()].some(
                player => player.alive
            )
        ) {

            this.phase = "gameover";

            this.bullets.clear();

            console.log("Game Over");

            return;
        }

        // Finish the round after all zombies are eliminated
        if (

            this.phase === "active" &&

            this.spawnedThisRound ===
            this.zombiesThisRound &&

            this.zombies.size === 0

        ) {

            this.phase = "intermission";

            this.nextRoundAt =

                now + INTERMISSION_TIME;

            console.log(
                `Round ${this.round} completed`
            );
        }
    }

    // ==========================================
    // SHARED GAME STATE
    // ==========================================

    // Return the current state to connected clients
    getState() {

        return {

            type: "state",

            // Map and PostgreSQL-backed shop catalog
            map: getMapData(),
            shop: getAllWeapons(),
            shopItems: {
                mysteryBox: MYSTERY_BOX_COST,
                upgrade: PACK_A_PUNCH_COST,
                ammoRefill: AMMO_REFILL_COST,
                healthPack: HEALTH_PACK_COST
            },

            maxHealth: MAX_HEALTH,
            heartDrops: [...this.heartDrops.values()],
            skipVotes: [...this.skipVotes].filter(id => this.players.get(id)?.alive),
            // Current match information
            round: this.round,

            phase: this.phase,

            zombiesRemaining:

                this.zombiesThisRound -

                this.spawnedThisRound +

                this.zombies.size,

            // Player information
            players: Array.from(

                this.players.values()

            ).map(player => ({

                id: player.id,

                username: player.username,

                // Position
                x: player.x,
                y: player.y,

                // Health and survival status
                health: player.health,
                hearts: player.hearts,

                alive: player.alive,

                // Player statistics
                points: player.points,
                coins: player.coins,
                coinsEarned: player.coinsEarned,

                kills: player.kills,

                // Current weapon
                weaponId: player.weaponId,

                weapon: getWeaponStats(

                    player.weaponId,

                    player.upgraded
                ),

                upgraded: player.upgraded,
                ownedWeapons: Object.keys(player.inventory || {}),

                // Ammunition
                ammo: player.ammo,

                reserveAmmo: player.reserveAmmo,

                // Aiming and reload status
                angle: player.angle,

                reloading: player.reloading
            })),

            // Zombie information
            zombies: Array.from(

                this.zombies.values()

            ).map(zombie => ({

                id: zombie.id,

                x: zombie.x,

                y: zombie.y,

                health: zombie.health,

                maxHealth: zombie.maxHealth
            })),

            // Projectile information
            bullets: Array.from(

                this.bullets.values()

            ).map(bullet => ({

                id: bullet.id,

                x: bullet.x,

                y: bullet.y,

                vx: bullet.vx,

                vy: bullet.vy,

                // Different weapons have different colors
                color: bullet.color,
                isPellet: bullet.isPellet === true
            }))
        };
    }
}

// Export the game class for lobby.js
module.exports = GameState;