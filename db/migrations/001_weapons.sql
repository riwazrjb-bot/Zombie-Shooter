-- Safe, additive migration for PostgreSQL-backed weapon definitions.
-- Existing account rows and custom weapon IDs are preserved.
CREATE TABLE IF NOT EXISTS public.weapons (
    id text PRIMARY KEY,
    name text NOT NULL,
    price integer,
    damage integer NOT NULL CHECK (damage > 0),
    shooting_range integer NOT NULL CHECK (shooting_range > 0),
    fire_cooldown integer NOT NULL CHECK (fire_cooldown >= 0),
    bullet_speed integer NOT NULL CHECK (bullet_speed > 0),
    magazine_size integer NOT NULL CHECK (magazine_size > 0),
    reserve_ammo integer NOT NULL CHECK (reserve_ammo >= 0),
    reload_time integer NOT NULL CHECK (reload_time >= 0),
    color text NOT NULL
);

INSERT INTO public.weapons
    (id, name, price, damage, shooting_range, fire_cooldown,
     bullet_speed, magazine_size, reserve_ammo, reload_time, color)
VALUES
    ('pistol', 'Pistol', 0, 25, 260, 250, 600, 12, 120, 1500, '#b2b5ac'),
    ('smg', 'SMG', 750, 35, 300, 120, 700, 30, 180, 1800, '#87958b'),
    ('rifle', 'Assault Rifle', 1500, 50, 400, 180, 850, 30, 150, 2200, '#a3a88e'),
    ('shotgun', 'Shotgun', 2000, 100, 180, 750, 550, 8, 48, 2500, '#9c7954'),
    ('raygun', 'Ray Gun', NULL, 150, 320, 400, 500, 20, 100, 2000, '#65e5a1')
ON CONFLICT (id) DO NOTHING;
