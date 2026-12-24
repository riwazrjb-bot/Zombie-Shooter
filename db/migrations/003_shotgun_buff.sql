-- Buff only the existing shotgun configuration. Fixed target values make this
-- migration idempotent; all other weapon definitions and prices stay intact.
UPDATE public.weapons
SET damage = 200,
    magazine_size = 12,
    reserve_ammo = 72,
    fire_cooldown = 500
WHERE id = 'shotgun';
