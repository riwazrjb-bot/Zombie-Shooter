-- Shorten reload delays by roughly ten percent. Fixed values make this safe to
-- reapply without repeatedly reducing reload times.
UPDATE public.weapons SET reload_time = 1350 WHERE id = 'pistol';
UPDATE public.weapons SET reload_time = 1600 WHERE id = 'smg';
UPDATE public.weapons SET reload_time = 2000 WHERE id = 'rifle';
UPDATE public.weapons SET reload_time = 2250 WHERE id = 'shotgun';
UPDATE public.weapons SET reload_time = 1800 WHERE id = 'raygun';
