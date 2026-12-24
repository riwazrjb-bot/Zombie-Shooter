--
-- PostgreSQL database dump
--

\restrict fwJJxCiaFcgdBNII2wrJsDzaCx4hvpFth2Tjmcx78ohVuoydwxcScOeDlxBLfsq

-- Dumped from database version 18.6 (Postgres.app)
-- Dumped by pg_dump version 18.6 (Postgres.app)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: lobbies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lobbies (
    id integer NOT NULL,
    code character varying(6) NOT NULL,
    host_user_id integer NOT NULL,
    status character varying(20) DEFAULT 'waiting'::character varying NOT NULL,
    max_players integer DEFAULT 4 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    name character varying(80) NOT NULL,
    CONSTRAINT lobbies_code_format CHECK (((code)::text ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$'::text)),
    CONSTRAINT lobbies_max_players_check CHECK (((max_players >= 1) AND (max_players <= 4))),
    CONSTRAINT lobbies_name_valid CHECK (((char_length(btrim((name)::text)) >= 1) AND (char_length(btrim((name)::text)) <= 80))),
    CONSTRAINT lobbies_status_check CHECK (((status)::text = ANY ((ARRAY['waiting'::character varying, 'in_game'::character varying, 'gameover'::character varying, 'interrupted'::character varying])::text[])))
);


--
-- Name: lobbies_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.lobbies ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.lobbies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: lobby_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lobby_members (
    id integer NOT NULL,
    lobby_id integer NOT NULL,
    user_id integer NOT NULL,
    role character varying(20) NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lobby_members_role_check CHECK (((role)::text = ANY ((ARRAY['player'::character varying, 'spectator'::character varying])::text[])))
);


--
-- Name: lobby_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.lobby_members ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.lobby_members_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: match_players; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.match_players (
    match_id bigint NOT NULL,
    user_id integer NOT NULL,
    total_zombie_kills integer NOT NULL,
    coins_earned integer NOT NULL,
    CONSTRAINT match_players_coins_earned_check CHECK ((coins_earned >= 0)),
    CONSTRAINT match_players_total_zombie_kills_check CHECK ((total_zombie_kills >= 0))
);


--
-- Name: matches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.matches (
    id bigint NOT NULL,
    lobby_id integer,
    lobby_code character varying(6),
    lobby_name character varying(80),
    final_round integer NOT NULL,
    started_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    source_key uuid NOT NULL,
    CONSTRAINT matches_final_round_check CHECK ((final_round >= 0)),
    CONSTRAINT matches_time_order CHECK ((completed_at >= started_at))
);


--
-- Name: matches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.matches ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.matches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    username character varying(50) NOT NULL,
    password_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.users ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: weapons; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.weapons (
    id text NOT NULL,
    name text NOT NULL,
    price integer,
    damage integer NOT NULL,
    shooting_range integer NOT NULL,
    fire_cooldown integer NOT NULL,
    bullet_speed integer NOT NULL,
    magazine_size integer NOT NULL,
    reserve_ammo integer NOT NULL,
    reload_time integer NOT NULL,
    color text NOT NULL,
    CONSTRAINT weapons_bullet_speed_check CHECK ((bullet_speed > 0)),
    CONSTRAINT weapons_damage_check CHECK ((damage > 0)),
    CONSTRAINT weapons_fire_cooldown_check CHECK ((fire_cooldown >= 0)),
    CONSTRAINT weapons_magazine_size_check CHECK ((magazine_size > 0)),
    CONSTRAINT weapons_price_check CHECK ((price >= 0)),
    CONSTRAINT weapons_reload_time_check CHECK ((reload_time >= 0)),
    CONSTRAINT weapons_reserve_ammo_check CHECK ((reserve_ammo >= 0)),
    CONSTRAINT weapons_shooting_range_check CHECK ((shooting_range > 0))
);


--
-- Name: lobbies lobbies_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lobbies
    ADD CONSTRAINT lobbies_code_key UNIQUE (code);


--
-- Name: lobbies lobbies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lobbies
    ADD CONSTRAINT lobbies_pkey PRIMARY KEY (id);


--
-- Name: lobby_members lobby_members_lobby_user_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lobby_members
    ADD CONSTRAINT lobby_members_lobby_user_unique UNIQUE (lobby_id, user_id);


--
-- Name: lobby_members lobby_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lobby_members
    ADD CONSTRAINT lobby_members_pkey PRIMARY KEY (id);


--
-- Name: lobby_members lobby_members_user_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lobby_members
    ADD CONSTRAINT lobby_members_user_unique UNIQUE (user_id);


--
-- Name: match_players match_players_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_players
    ADD CONSTRAINT match_players_pkey PRIMARY KEY (match_id, user_id);


--
-- Name: matches matches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.matches
    ADD CONSTRAINT matches_pkey PRIMARY KEY (id);


--
-- Name: matches matches_source_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.matches
    ADD CONSTRAINT matches_source_key_key UNIQUE (source_key);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);


--
-- Name: weapons weapons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weapons
    ADD CONSTRAINT weapons_pkey PRIMARY KEY (id);


--
-- Name: lobby_members_lobby_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lobby_members_lobby_idx ON public.lobby_members USING btree (lobby_id);


--
-- Name: lobby_members_lobby_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX lobby_members_lobby_role_idx ON public.lobby_members USING btree (lobby_id, role);


--
-- Name: match_players_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX match_players_user_idx ON public.match_players USING btree (user_id, match_id);


--
-- Name: matches_completed_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX matches_completed_at_idx ON public.matches USING btree (completed_at DESC);


--
-- Name: lobbies lobbies_host_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lobbies
    ADD CONSTRAINT lobbies_host_user_id_fkey FOREIGN KEY (host_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: lobby_members lobby_members_lobby_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lobby_members
    ADD CONSTRAINT lobby_members_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES public.lobbies(id) ON DELETE CASCADE;


--
-- Name: lobby_members lobby_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lobby_members
    ADD CONSTRAINT lobby_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: match_players match_players_match_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_players
    ADD CONSTRAINT match_players_match_id_fkey FOREIGN KEY (match_id) REFERENCES public.matches(id) ON DELETE CASCADE;


--
-- Name: match_players match_players_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.match_players
    ADD CONSTRAINT match_players_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: matches matches_lobby_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.matches
    ADD CONSTRAINT matches_lobby_id_fkey FOREIGN KEY (lobby_id) REFERENCES public.lobbies(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict fwJJxCiaFcgdBNII2wrJsDzaCx4hvpFth2Tjmcx78ohVuoydwxcScOeDlxBLfsq

