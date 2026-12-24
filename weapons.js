
// weapons.js - Zombie Survival weapon configurations

const crypto = require("crypto");

// ==========================================
// WEAPON CONFIGURATIONS
// ==========================================

const WEAPONS = {

    // Default starting weapon
    pistol: {
        id: "pistol",
        name: "Pistol",
        price: 0,
        damage: 25,
        magazineSize: 12,
        reserveAmmo: 120,
        fireCooldown: 250,
        reloadTime: 1500,
        bulletSpeed: 600,
        range: 260,
        color: "#b2b5ac"
    },

    // Submachine gun
    smg: {
        id: "smg",
        name: "SMG",
        price: 750,
        damage: 35,
        magazineSize: 30,
        reserveAmmo: 180,
        fireCooldown: 120,
        reloadTime: 1800,
        bulletSpeed: 700,
        range: 300,
        color: "#87958b"
    },

    // Assault rifle
    rifle: {
        id: "rifle",
        name: "Assault Rifle",
        price: 1500,
        damage: 50,
        magazineSize: 30,
        reserveAmmo: 150,
        fireCooldown: 180,
        reloadTime: 2200,
        bulletSpeed: 850,
        range: 400,
        color: "#a3a88e"
    },

    // Shotgun
    shotgun: {
        id: "shotgun",
        name: "Shotgun",
        price: 2000,
        // Total blast damage across five pellets when every pellet connects.
        damage: 200,
        magazineSize: 12,
        reserveAmmo: 72,
        fireCooldown: 500,
        reloadTime: 2500,
        bulletSpeed: 550,
        range: 180,
        color: "#9c7954"
    },

    // Special Mystery Box weapon
    raygun: {
        id: "raygun",
        name: "Ray Gun",
        price: null,
        damage: 150,
        magazineSize: 20,
        reserveAmmo: 100,
        fireCooldown: 400,
        reloadTime: 2000,
        bulletSpeed: 500,
        range: 320,
        color: "#65e5a1"
    }
};

// Defaults keep map metadata available during module loading. The authoritative
// cache is replaced from PostgreSQL before the HTTP server starts listening.
async function loadWeaponConfigs(pool) {
    const result = await pool.query(
        `SELECT id, name, price, damage, shooting_range, fire_cooldown,
                bullet_speed, magazine_size, reserve_ammo, reload_time, color
         FROM public.weapons`
    );
    if (result.rows.length === 0) {
        throw new Error("No weapon configurations found in public.weapons.");
    }
    for (const row of result.rows) {
        WEAPONS[row.id] = {
            id: row.id,
            name: row.name,
            price: row.price === null ? null : Number(row.price),
            damage: Number(row.damage),
            range: Number(row.shooting_range),
            fireCooldown: Number(row.fire_cooldown),
            bulletSpeed: Number(row.bullet_speed),
            magazineSize: Number(row.magazine_size),
            reserveAmmo: Number(row.reserve_ammo),
            reloadTime: Number(row.reload_time),
            color: row.color
        };
    }
}

// ==========================================
// PURCHASE SETTINGS
// ==========================================

const MYSTERY_BOX_COST = 950;
const PACK_A_PUNCH_COST = 5000;
const AMMO_REFILL_COST = 250;

// Weapons available from the Mystery Box
const MYSTERY_BOX_WEAPONS = [
    "smg",
    "rifle",
    "shotgun",
    "raygun"
];

// ==========================================
// WEAPON FUNCTIONS
// ==========================================

// Retrieve a weapon's configuration
function getWeapon(weaponId) {

    if (!Object.hasOwn(WEAPONS, weaponId)) {
        return null;
    }

    // Return a copy so players cannot modify
    // the original weapon configuration
    return { ...WEAPONS[weaponId] };
}

// Get all available weapon configurations
function getAllWeapons() {

    return Object.values(WEAPONS).map(
        weapon => ({ ...weapon })
    );
}

// Get the default starting weapon
function getStartingWeapon() {

    return getWeapon("pistol");
}

// Select a random Mystery Box weapon
function getMysteryWeapon(excludedIds = []) {
    const available = MYSTERY_BOX_WEAPONS.filter(
        weaponId => !excludedIds.includes(weaponId)
    );
    if (available.length === 0) return null;
    const index = crypto.randomInt(available.length);
    const weaponId = available[index];

    return getWeapon(weaponId);
}

// ==========================================
// PACK-A-PUNCH UPGRADES
// ==========================================

// Create an upgraded version of a weapon
function upgradeWeapon(weaponId) {

    const weapon = getWeapon(weaponId);

    if (!weapon) return null;

    return {

        ...weapon,

        name: `${weapon.name} MK II`,

        upgraded: true,

        // Double the weapon's damage
        damage: weapon.damage * 2,

        // Increase magazine capacity
        magazineSize: Math.ceil(
            weapon.magazineSize * 1.5
        ),

        // Increase reserve ammunition
        reserveAmmo: Math.ceil(
            weapon.reserveAmmo * 1.5
        ),

        // Improve firing and reload speed
        fireCooldown: Math.round(
            weapon.fireCooldown * 0.85
        ),

        reloadTime: Math.round(
            weapon.reloadTime * 0.8
        ),

        // Gold color for upgraded weapons
        color: "#e5c36a"
    };
}

// Get either a normal or upgraded weapon
function getWeaponStats(weaponId, upgraded = false) {

    return upgraded
        ? upgradeWeapon(weaponId)
        : getWeapon(weaponId);
}

// ==========================================
// EXPORT FUNCTIONS AND SETTINGS
// ==========================================

module.exports = {

    MYSTERY_BOX_COST,
    PACK_A_PUNCH_COST,
    AMMO_REFILL_COST,
    loadWeaponConfigs,

    getWeapon,
    getAllWeapons,
    getStartingWeapon,
    getMysteryWeapon,
    upgradeWeapon,
    getWeaponStats
};
