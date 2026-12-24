
// lobby.js - Zombie Survival M4 multiplayer lobby management

const crypto = require("crypto");
const WebSocket = require("ws");
const GameState = require("./gameState");
const pool = require("./db/pool");

// ==========================================
// LOBBY SETTINGS
// ==========================================

// Maximum number of users in each lobby
const MAX_PLAYERS = 4;
const MAX_SPECTATORS = 10;

// Store all active lobbies
const lobbies = new Map();

// Store each connection's lobby membership
const connections = new Map();
const soloGames = new Map();
const codeAttempts = new Map();

// ==========================================
// LOBBY CODE GENERATION
// ==========================================

// Generate a unique six-character lobby code
function generateCode() {

    const characters =
        "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    let code;

    do {

        code = "";

        for (let i = 0; i < 6; i++) {

            const index = crypto.randomInt(
                characters.length
            );

            code += characters[index];
        }

    } while (lobbies.has(code));

    return code;
}

// ==========================================
// WEBSOCKET COMMUNICATION
// ==========================================

// Send a message to one connected user
function send(ws, message) {

    if (ws && ws.readyState === WebSocket.OPEN) {

        ws.send(JSON.stringify(message));
    }
}

// Send an error message to a user
function sendError(ws, message) {

    send(ws, {

        type: "error",

        message
    });
}

// Broadcast information only to members of one lobby
function broadcastLobby(lobby, message) {

    const data = JSON.stringify(message);

    for (const member of lobby.members.values()) {

        if (
            member.ws &&
            member.ws.readyState === WebSocket.OPEN
        ) {

            member.ws.send(data);
        }
    }
}

// Rebuild waiting rooms and interrupted rooms as empty runtime shells. Active
// rooms have no recoverable runtime state and are marked interrupted at startup.
async function restoreWaitingLobbies() {
    await pool.query(`UPDATE public.lobbies SET status='interrupted', updated_at=now() WHERE status='in_game'`);
    // Membership rows belong to a completed runtime and are no longer resumable.
    // Match history has its own references, so remove these stale reservations.
    await pool.query(`DELETE FROM public.lobby_members WHERE lobby_id IN (SELECT id FROM public.lobbies WHERE status='gameover')`);
    const result = await pool.query(
        `SELECT l.id, l.code, l.name, l.host_user_id, l.max_players,
                u.username AS host_username
         FROM public.lobbies l JOIN public.users u ON u.id = l.host_user_id
         WHERE l.status IN ('waiting', 'interrupted') ORDER BY l.created_at`
    );
    for (const row of result.rows) {
        const memberRows = await pool.query(
            `SELECT lm.user_id, lm.role, u.username
             FROM public.lobby_members lm JOIN public.users u ON u.id = lm.user_id
             WHERE lm.lobby_id = $1 ORDER BY lm.joined_at, lm.id`, [row.id]
        );
        const players = memberRows.rows.filter(m => m.role === "player");
        if (!players.length || players.length > Math.min(MAX_PLAYERS, row.max_players)) {
            console.warn(`Skipping unreconciled waiting lobby ${row.code}.`);
            continue;
        }
        let hostId = String(row.host_user_id);
        if (!players.some(p => String(p.user_id) === hostId)) {
            hostId = String(players[0].user_id);
            await pool.query(`UPDATE public.lobbies SET host_user_id=$1, updated_at=now() WHERE id=$2`, [hostId, row.id]);
        }
        const lobby = {
            code: row.code, name: row.name, databaseId: row.id,
            databaseStatus: row.status, hostId, members: new Map(),
            game: new GameState(), lastPhase: "waiting",
            matchId: null, matchStartedAt: null, matchSaved: false
        };
        for (const memberRow of memberRows.rows) {
            const id = String(memberRow.user_id);
            if (memberRow.role === "player") lobby.game.addPlayer(id, memberRow.username);
            lobby.members.set(id, { id, username: memberRow.username, role: memberRow.role, ws: null });
        }
        lobbies.set(lobby.code, lobby);
    }
}

async function saveMatchResult(lobby) {
    if (!lobby.matchId || lobby.matchSaved || Date.now() < (lobby.nextHistorySaveAt || 0)) return;
    lobby.nextHistorySaveAt = Date.now() + 5000;
    await withTransaction(async client => {
        const saved = await client.query(
            `INSERT INTO public.matches
                (lobby_id, lobby_code, lobby_name, final_round, started_at, source_key)
             VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (source_key) DO NOTHING RETURNING id`,
            [lobby.databaseId || null, lobby.code || "SOLO", lobby.name || "Single Player", lobby.game.round,
             new Date(lobby.matchStartedAt), lobby.matchId]
        );
        if (saved.rowCount) {
            for (const player of lobby.game.players.values()) {
                await client.query(
                    `INSERT INTO public.match_players (match_id,user_id,total_zombie_kills,coins_earned)
                     VALUES ($1,$2,$3,$4) ON CONFLICT (match_id,user_id) DO NOTHING`,
                    [saved.rows[0].id, player.id, player.kills, player.coinsEarned]
                );
            }
        }
    });
    lobby.matchSaved = true;
}

// ==========================================
// LOBBY INFORMATION
// ==========================================

// Return the current lobby information
function lobbyInfo(lobby) {

    const players = [];

    const spectators = [];

    // Separate active players from spectators
    for (const member of lobby.members.values()) {

        const info = {

            id: member.id,

            username: member.username,

            role: member.role
        };

        if (member.role === "player") {

            players.push(info);

        } else {

            spectators.push(info);
        }
    }

    return {

        type: "lobby_update",

        code: lobby.code,
        name: lobby.name,

        // Host information
        hostId: lobby.hostId,

        host: lobby.members.get(
            lobby.hostId
        )?.username,

        // Current match status
        status: lobby.databaseStatus === "interrupted" && lobby.game.phase === "waiting"
            ? "interrupted" : lobby.game.phase,

        maxPlayers: MAX_PLAYERS,

        maxSpectators: MAX_SPECTATORS,

        players,

        spectators
    };
}

// Update the lobby interface for all members
function updateLobby(lobby) {

    broadcastLobby(
        lobby,
        lobbyInfo(lobby)
    );
}

// Broadcast the current game state
function broadcastGameState(lobby) {

    broadcastLobby(lobby, {

        ...lobby.game.getState(),

        code: lobby.code
    });
}

async function withTransaction(work) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}

function databaseStatus(phase) {
    if (phase === "gameover") return "gameover";
    if (phase === "waiting") return "waiting";
    return "in_game";
}

function persistLobbyStatus(lobby, status) {
    if (!lobby.databaseId || lobby.databaseStatus === status) return Promise.resolve();
    lobby.statusWrite = (lobby.statusWrite || Promise.resolve()).catch(() => {}).then(async () => {
        if (lobby.databaseStatus === status) return;
        await pool.query(
            `UPDATE public.lobbies SET status = $1, updated_at = now() WHERE id = $2`,
            [status, lobby.databaseId]
        );
        lobby.databaseStatus = status;
    });
    return lobby.statusWrite;
}

// Find the lobby associated with a connection
function getLobby(ws) {

    const membership = connections.get(ws);

    if (!membership) return null;

    return lobbies.get(
        membership.code
    ) || null;
}

// ==========================================
// LOBBY MEMBERSHIP
// ==========================================

// Add a connection to a lobby
function addMember(lobby, ws, role) {

    // Use the authenticated database user ID
    const id = String(ws.userId);

    const member = {

        id,

        username:
            ws.username || `Player ${id}`,

        role,

        ws
    };

    // Store the member in the lobby
    lobby.members.set(id, member);

    // Store the connection's membership
    connections.set(ws, {

        code: lobby.code,

        id,

        role
    });

    // Only active players receive a playable character
    if (role === "player") {

        lobby.game.addPlayer(

            id,

            member.username
        );
    }
}

// Check whether this account is already in a lobby
function accountInLobby(ws) {

    const id = String(ws.userId);

    for (const lobby of lobbies.values()) {

        if (lobby.members.has(id)) {

            return true;
        }
    }

    return false;
}

// Rebind a reconnecting authenticated account to its existing lobby member.
// The GameState object is retained, so coins, inventory, health and position
// survive a short WebSocket disconnect without creating a duplicate player.
function resumeMembership(ws) {
    const id = String(ws.userId);
    const solo = soloGames.get(id);
    if (solo) {
        if (solo.ws && solo.ws !== ws) {
            if (solo.ws.readyState === WebSocket.OPEN) solo.ws.close(1000, "Account reconnected");
        }
        solo.ws = ws;
        send(ws, { type: "solo_started", username: ws.username });
        send(ws, { ...solo.game.getState(), type: "state", mode: "solo", code: "SOLO" });
        return true;
    }
    for (const lobby of lobbies.values()) {
        const member = lobby.members.get(id);
        if (!member) continue;
        const previousSocket = member.ws;
        if (previousSocket && previousSocket !== ws) {
            connections.delete(previousSocket);
            if (previousSocket.readyState === WebSocket.OPEN) {
                previousSocket.close(1000, "Account reconnected");
            }
        }
        member.ws = ws;
        connections.set(ws, { code: lobby.code, id, role: member.role });
        send(ws, { type: "lobby_joined", code: lobby.code, role: member.role, status: lobby.game.phase });
        send(ws, { ...lobby.game.getState(), code: lobby.code });
        updateLobby(lobby);
        return true;
    }
    return false;
}

// ==========================================
// CREATE PRIVATE LOBBY
// ==========================================

// Create a new private lobby
async function createLobby(ws, rawName) {

    if (typeof rawName !== "string") return sendError(ws, "Enter a lobby name.");
    const name = rawName.trim();
    if (!name || name.length > 80) return sendError(ws, "Lobby names must be 1–80 characters.");

    // Prevent duplicate lobby memberships
    if (
        connections.has(ws) ||
        accountInLobby(ws) ||
        soloGames.has(String(ws.userId))
    ) {

        return sendError(

            ws,

            "Your account is already in a lobby."
        );
    }

    let code;
    let databaseId;
    for (let attempt = 0; attempt < 5; attempt++) {
        code = generateCode();
        try {
            databaseId = await withTransaction(async client => {
                const created = await client.query(
                    `INSERT INTO public.lobbies (code, name, host_user_id, status, max_players)
                     VALUES ($1, $2, $3, 'waiting', $4) RETURNING id`,
                    [code, name, ws.userId, MAX_PLAYERS]
                );
                const id = created.rows[0].id;
                await client.query(
                    `INSERT INTO public.lobby_members (lobby_id, user_id, role)
                     VALUES ($1, $2, 'player')`,
                    [id, ws.userId]
                );
                return id;
            });
            break;
        } catch (error) {
            if (error.code === "23505" && attempt < 4) continue;
            sendError(ws, error.code === "23505"
                ? "Your account already belongs to a lobby."
                : "Unable to create lobby. Please try again.");
            console.error("Lobby creation database error:", error.message);
            return;
        }
    }

    // Each lobby receives its own independent game
    const lobby = {

        code,
        name,

        databaseId,
        databaseStatus: "waiting",

        hostId: String(ws.userId),

        members: new Map(),

        // Separate players, zombies, bullets,
        // rounds, weapons and purchasing state
        game: new GameState(),

        lastPhase: "waiting",
        matchId: null,
        matchStartedAt: null,
        matchSaved: false
    };

    // Save the new lobby
    lobbies.set(code, lobby);

    // Add the creator as the first player
    addMember(
        lobby,
        ws,
        "player"
    );

    // Notify the creator
    send(ws, {

        type: "lobby_created",

        code,
        name,

        role: "player",

        status: lobby.game.phase
    });

    // Update the lobby interface
    updateLobby(lobby);

    console.log(
        `Lobby ${code} created by ${ws.username}`
    );
}

// ==========================================
// JOIN LOBBY AND SPECTATOR MODE
// ==========================================

// Join an existing lobby
async function joinLobby(ws, code, spectate = false, expectedLobbyId = null) {

    const now = Date.now();
    const attempts = codeAttempts.get(String(ws.userId)) || { startedAt: now, count: 0 };
    if (now - attempts.startedAt > 60000) {
        attempts.startedAt = now;
        attempts.count = 0;
    }
    attempts.count++;
    codeAttempts.set(String(ws.userId), attempts);
    if (attempts.count > 8) return sendError(ws, "Too many code attempts. Try again in one minute.");

    // Prevent joining multiple lobbies
    if (
        connections.has(ws) ||
        accountInLobby(ws) ||
        soloGames.has(String(ws.userId))
    ) {

        return sendError(

            ws,

            "Your account is already in a lobby."
        );
    }

    // Validate the lobby code
    if (typeof code !== "string") {

        return sendError(
            ws,
            "Invalid lobby code."
        );
    }

    code = code.trim().toUpperCase();

    if (code.length !== 6) {

        return sendError(
            ws,
            "Enter a valid six-character lobby code."
        );
    }

    const lobby = lobbies.get(code);

    if (!lobby) {

        return sendError(
            ws,
            "Lobby not found."
        );
    }

    if (expectedLobbyId !== null && String(lobby.databaseId) !== String(expectedLobbyId)) {
        return sendError(ws, "That code does not match the selected lobby.");
    }
    // Active and completed matches admit code holders as spectators.
    spectate = Boolean(spectate || lobby.game.phase !== "waiting");

    // Determine the user's role
    const role = spectate
        ? "spectator"
        : "player";

    try {
        await withTransaction(async client => {
            const locked = await client.query(
                `SELECT id, status, max_players FROM public.lobbies WHERE id = $1 AND code = $2 FOR UPDATE`,
                [lobby.databaseId, code]
            );
            if (!locked.rowCount) throw new Error("LOBBY_NOT_FOUND");
            const row = locked.rows[0];
            if (row.status !== lobby.databaseStatus) throw new Error("LOBBY_STATUS_CHANGED");
            if (!spectate && !["waiting", "interrupted"].includes(row.status)) throw new Error("MATCH_STARTED");
            const duplicate = await client.query(
                `SELECT 1 FROM public.lobby_members WHERE user_id = $1`,
                [ws.userId]
            );
            if (duplicate.rowCount) throw new Error("ALREADY_MEMBER");
            const counts = await client.query(
                `SELECT role, count(*)::int AS count FROM public.lobby_members WHERE lobby_id = $1 GROUP BY role`,
                [row.id]
            );
            const countByRole = Object.fromEntries(counts.rows.map(item => [item.role, item.count]));
            if (!spectate && (countByRole.player || 0) >= Math.min(MAX_PLAYERS, row.max_players)) throw new Error("PLAYER_FULL");
            if (spectate && (countByRole.spectator || 0) >= MAX_SPECTATORS) throw new Error("SPECTATOR_FULL");
            await client.query(
                `INSERT INTO public.lobby_members (lobby_id, user_id, role) VALUES ($1, $2, $3)`,
                [row.id, ws.userId, role]
            );
        });
    } catch (error) {
        const messages = {
            LOBBY_NOT_FOUND: "Lobby not found.",
            LOBBY_STATUS_CHANGED: "Lobby status changed. Rejoin and try again.",
            MATCH_STARTED: "Match already started. Try spectating.",
            ALREADY_MEMBER: "Your account is already in a lobby.",
            PLAYER_FULL: "Lobby is full.",
            SPECTATOR_FULL: "Spectator slots are full."
        };
        sendError(ws, messages[error.message] || "Unable to join lobby. Please try again.");
        if (!messages[error.message]) console.error("Lobby join database error:", error.message);
        return;
    }

    codeAttempts.delete(String(ws.userId));

    // Add the user to the lobby
    addMember(lobby, ws, role);

    // Notify the new member
    send(ws, {

        type: "lobby_joined",

        code,

        role,

        status: lobby.game.phase
    });

    // Update everyone in the lobby
    updateLobby(lobby);

    // Send the current game state to the new member
    // This includes weapons, ammo, points and health
    send(ws, {

        ...lobby.game.getState(),

        code: lobby.code
    });

    console.log(

        `${ws.username} joined ${code} as ${role}`
    );
}

async function listLobbies(ws) {
    if (connections.has(ws) || soloGames.has(String(ws.userId))) {
        return sendError(ws, "Leave your current match before browsing lobbies.");
    }
    try {
        const result = await pool.query(
            `SELECT l.id, l.name, l.status, l.max_players, host.username AS host,
                    count(*) FILTER (WHERE lm.role = 'player')::int AS player_count,
                    count(*) FILTER (WHERE lm.role = 'spectator')::int AS spectator_count
             FROM public.lobbies l
             JOIN public.users host ON host.id = l.host_user_id
             LEFT JOIN public.lobby_members lm ON lm.lobby_id = l.id
             WHERE l.status IN ('waiting', 'in_game', 'interrupted')
             GROUP BY l.id, host.username
             HAVING (l.status IN ('waiting', 'interrupted') AND count(*) FILTER (WHERE lm.role = 'player') < l.max_players)
                 OR (l.status = 'in_game' AND count(*) FILTER (WHERE lm.role = 'spectator') < $1)
             ORDER BY l.created_at DESC`,
            [MAX_SPECTATORS]
        );
        send(ws, {
            type: "lobby_list",
            lobbies: result.rows.map(row => ({
                id: String(row.id),
                name: row.name,
                host: row.host,
                playerCount: row.player_count,
                maxPlayers: row.max_players,
                status: row.status
            }))
        });
    } catch (error) {
        console.error("Lobby list query failed:", error.message);
        sendError(ws, "Unable to load lobbies. Please refresh.");
    }
}

function sendSoloState(solo) {
    if (solo.ws?.readyState !== WebSocket.OPEN) return;
    send(solo.ws, { ...solo.game.getState(), mode: "solo", code: "SOLO" });
}

function startSolo(ws) {
    const id = String(ws.userId);
    if (connections.has(ws) || accountInLobby(ws)) return sendError(ws, "Leave your multiplayer lobby first.");
    const existing = soloGames.get(id);
    if (existing) {
        if (existing.ws && existing.ws !== ws && existing.ws.readyState === WebSocket.OPEN) {
            existing.ws.close(1000, "Account reconnected");
        }
        existing.ws = ws;
        send(ws, { type: "solo_started", username: ws.username });
        sendSoloState(existing);
        return;
    }
    const game = new GameState();
    game.addPlayer(id, ws.username || `Player ${id}`);
    if (!game.startGame()) return sendError(ws, "Unable to start solo match.");
    const solo = { userId: id, ws, game, matchId: crypto.randomUUID(), matchStartedAt: Date.now(), matchSaved: false, lastPhase: game.phase };
    soloGames.set(id, solo);
    send(ws, { type: "solo_started", username: ws.username });
    sendSoloState(solo);
}

function handleSoloMessage(ws, message) {
    const id = String(ws.userId);
    const solo = soloGames.get(id);
    if (!solo || solo.ws !== ws) return false;
    switch (message.type) {
        case "move": solo.game.movePlayer(id, message.direction); break;
        case "aim": solo.game.aimPlayer(id, message.x, message.y); break;
        case "shoot": solo.game.shoot(id, message.x, message.y); break;
        case "reload": solo.game.reload(id); break;
        case "skip_intermission": solo.game.skipIntermission(id); break;
        case "open_shop": solo.game.setShopOpen(id, true); break;
        case "close_shop": solo.game.setShopOpen(id, false); break;
        case "shop_purchase": {
            const result = solo.game.purchaseShopItem(id, message.itemType, message.weaponId);
            send(ws, { type: "purchase_result", ...result });
            break;
        }
        case "equip_weapon": {
            const result = solo.game.selectOwnedWeapon(id, message.weaponId);
            send(ws, { type: "purchase_result", ...result });
            break;
        }
        case "solo_restart":
            if (solo.game.startGame()) {
                solo.matchId = crypto.randomUUID();
                solo.matchStartedAt = Date.now();
                solo.matchSaved = false;
                solo.lastPhase = solo.game.phase;
                send(ws, { type: "solo_started", username: ws.username });
                sendSoloState(solo);
            }
            break;
        case "leave_solo":
            soloGames.delete(id);
            send(ws, { type: "solo_left" });
            break;
        default: return false;
    }
    return true;
}

// ==========================================
// START AND RESTART MATCHES
// ==========================================

// Start or restart a match
async function startLobby(ws) {

    const lobby = getLobby(ws);

    if (!lobby) {

        return sendError(
            ws,
            "Join a lobby first."
        );
    }

    // Only the host can start or restart the game
    if (
        lobby.hostId !== String(ws.userId)
    ) {

        return sendError(

            ws,

            "Only the host can start the match."
        );
    }

    await lobby.statusWrite;
    const previousStatus = lobby.databaseStatus;
    try {
        const updated = await pool.query(
            `UPDATE public.lobbies SET status = 'in_game', updated_at = now()
             WHERE id = $1 AND host_user_id = $2 AND status IN ('waiting', 'gameover', 'interrupted')
             RETURNING id`,
            [lobby.databaseId, ws.userId]
        );
        if (!updated.rowCount) return sendError(ws, "Only the host can start this lobby, or the lobby is not ready.");
        lobby.databaseStatus = "in_game";
    } catch (error) {
        console.error("Lobby start database error:", error.message);
        return sendError(ws, "Unable to start match. Please try again.");
    }

    // GameState validates whether a match can start
    const started = (() => {
        const ok = lobby.game.startGame();
        if (ok) {
            lobby.matchId = crypto.randomUUID();
            lobby.matchStartedAt = Date.now();
            lobby.matchSaved = false;
        }
        return ok;
    })();

    if (!started) {

        await persistLobbyStatus(lobby, previousStatus).catch(error =>
            console.error("Unable to restore lobby status:", error.message)
        );

        return sendError(

            ws,

            "Unable to start the match."
        );
    }

    lobby.lastPhase = lobby.game.phase;

    // Notify all players and spectators
    broadcastLobby(lobby, {

        type: "game_started",

        code: lobby.code
    });

    // Update lobby information
    updateLobby(lobby);

    // Send the initial game state
    broadcastGameState(lobby);

    console.log(
        `Match started in ${lobby.code}`
    );
}

// ==========================================
// LEAVE LOBBY AND DISCONNECT
// ==========================================

// Remove a player or spectator from a lobby
async function leaveLobby(ws, { notify = true } = {}) {

    const membership = connections.get(ws);

    if (!membership) return;

    const lobby = lobbies.get(
        membership.code
    );

    if (!lobby) return;

    let outcome;
    try {
        outcome = await withTransaction(async client => {
            const locked = await client.query(
                `SELECT id, host_user_id FROM public.lobbies WHERE id = $1 FOR UPDATE`,
                [lobby.databaseId]
            );
            if (!locked.rowCount) return { close: true, role: membership.role };
            const deleted = await client.query(
                `DELETE FROM public.lobby_members WHERE lobby_id = $1 AND user_id = $2 RETURNING role`,
                [lobby.databaseId, membership.id]
            );
            const remaining = await client.query(
                `SELECT user_id, role FROM public.lobby_members WHERE lobby_id = $1 ORDER BY joined_at, id`,
                [lobby.databaseId]
            );
            const activePlayers = remaining.rows.filter(row => row.role === "player");
            if (activePlayers.length === 0) {
                await client.query(`DELETE FROM public.lobbies WHERE id = $1`, [lobby.databaseId]);
                return { close: true, role: deleted.rows[0]?.role || membership.role };
            }
            let nextHostId = locked.rows[0].host_user_id;
            if (String(nextHostId) === membership.id) {
                nextHostId = activePlayers[0].user_id;
                await client.query(
                    `UPDATE public.lobbies SET host_user_id = $1, updated_at = now() WHERE id = $2`,
                    [nextHostId, lobby.databaseId]
                );
            }
            return { close: false, role: deleted.rows[0]?.role || membership.role, hostId: String(nextHostId) };
        });
    } catch (error) {
        console.error("Lobby leave database error:", error.message);
        sendError(ws, "Unable to leave lobby right now. Please try again.");
        return;
    }

    // Mutate memory only after the membership transaction commits.
    connections.delete(ws);

    // Remove the member from the lobby
    lobby.members.delete(
        membership.id
    );

    // Remove their character from the game
    if (outcome.role === "player") {

        lobby.game.removePlayer(
            membership.id
        );
    }

    // Notify the user that they left
    if (notify) send(ws, {

        type: "lobby_left"
    });

    // Close the lobby if no active players remain
    if (outcome.close || lobby.game.players.size === 0) {

        // Notify any remaining spectators
        for (
            const member
            of lobby.members.values()
        ) {

            connections.delete(
                member.ws
            );

            send(member.ws, {

                type: "lobby_closed",

                message:
                    "All players have left the match."
            });
        }

        lobby.members.clear();

        lobbies.delete(lobby.code);

        console.log(
            `Lobby ${lobby.code} closed`
        );

        return;
    }

    // Transfer host privileges if the host leaves
    if (lobby.hostId === membership.id) {
        lobby.hostId = outcome.hostId;
        const nextHost = lobby.members.get(lobby.hostId);
        if (nextHost) console.log(`${nextHost.username} is now host of ${lobby.code}`);
    }

    // Update remaining players and spectators
    updateLobby(lobby);

    broadcastGameState(lobby);
}

function handleDisconnect(ws) {
    // Give transient network drops time to reconnect without losing match state.
    const expireMember = async () => {
        if (!connections.has(ws)) return;
        await leaveLobby(ws, { notify: false });
        // A transient database failure must not strand the membership forever.
        if (connections.has(ws)) {
            const retry = setTimeout(expireMember, 5000);
            retry.unref?.();
        }
    };
    const timer = setTimeout(expireMember, 15000);
    timer.unref?.();
    const userId = String(ws.userId);
    const solo = soloGames.get(userId);
    if (solo?.ws === ws) {
        const soloTimer = setTimeout(() => {
            if (soloGames.get(userId)?.ws === ws) soloGames.delete(userId);
        }, 15000);
        soloTimer.unref?.();
    }
}

// ==========================================
// GAMEPLAY ACTIONS
// ==========================================

// Process gameplay actions from active players
function handleGameAction(ws, message) {

    const membership = connections.get(ws);

    if (!membership) return;

    // Spectators cannot move, shoot, reload
    // or purchase weapons
    if (membership.role !== "player") {

        return;
    }

    const lobby = lobbies.get(
        membership.code
    );

    if (!lobby) return;

    // Use the authenticated player's ID
    const id = membership.id;

    switch (message.type) {

        // ==================================
        // PLAYER MOVEMENT
        // ==================================

        case "move":

            lobby.game.movePlayer(

                id,

                message.direction
            );

            break;

        // ==================================
        // MOUSE AIMING
        // ==================================

        case "aim":

            lobby.game.aimPlayer(

                id,

                message.x,

                message.y
            );

            break;

        case "open_shop":
            lobby.game.setShopOpen(id, true);
            break;

        case "close_shop":
            lobby.game.setShopOpen(id, false);
            break;

        // ==================================
        // SHOOTING
        // ==================================

        case "shoot":

            lobby.game.shoot(

                id,

                message.x,

                message.y
            );

            break;

        // ==================================
        // RELOADING
        // ==================================

        case "reload":

            lobby.game.reload(id);

            break;

        case "skip_intermission":

            lobby.game.skipIntermission(id);

            break;

        // ==================================
        // WEAPON PURCHASES AND UPGRADES
        // ==================================

        case "shop_purchase": {
            if (typeof message.itemType !== "string") return sendError(ws, "Invalid shop item.");
            if (message.itemType === "weapon" && typeof message.weaponId !== "string") return sendError(ws, "Invalid weapon.");
            const result = lobby.game.purchaseShopItem(id, message.itemType, message.weaponId);
            send(ws, { type: "purchase_result", ...result });
            if (result.success) broadcastGameState(lobby);
            break;
        }

        case "equip_weapon": {
            if (typeof message.weaponId !== "string") return sendError(ws, "Invalid weapon.");
            const result = lobby.game.selectOwnedWeapon(id, message.weaponId);
            send(ws, { type: "purchase_result", ...result });
            if (result.success) broadcastGameState(lobby);
            break;
        }

        default:

            sendError(

                ws,

                "Unknown gameplay action."
            );
    }
}

// ==========================================
// WEBSOCKET MESSAGE HANDLER
// ==========================================

// Process incoming WebSocket messages
async function handleLobbyMessage(ws, message) {

    // Reject malformed messages
    if (

        !message ||

        typeof message !== "object" ||

        Array.isArray(message)

    ) {

        return sendError(
            ws,
            "Invalid message."
        );
    }

    // Require an authenticated database user ID
    if (ws.userId == null) {

        return sendError(

            ws,

            "Authentication required."
        );
    }

    const invalid = validateClientMessage(message);
    if (invalid) return sendError(ws, invalid);

    if (handleSoloMessage(ws, message)) return;

    switch (message.type) {

        case "start_solo":
            startSolo(ws);
            break;

        case "list_lobbies":
            await listLobbies(ws);
            break;

        // Create a private lobby
        case "create_lobby":

            await createLobby(ws, message.name);

            break;

        // Join an existing lobby
        case "join_lobby":

            await joinLobby(

                ws,

                message.code,

                false
            );

            break;

        case "join_selected":
            if (message.lobbyId == null) return sendError(ws, "Select a lobby first.");
            await joinLobby(ws, message.code, false, message.lobbyId);
            break;

        // Join as a spectator
        case "spectate":

            await joinLobby(

                ws,

                message.code,

                true
            );

            break;

        // Start or restart a match
        case "start_game":

        case "restart_game":

            await startLobby(ws);

            break;

        // Leave the current lobby
        case "leave_lobby":

            await leaveLobby(ws);

            break;

        // Forward gameplay actions to GameState
        case "move":

        case "aim":

        case "open_shop":

        case "close_shop":

        case "shoot":

        case "reload":

        case "skip_intermission":

        case "shop_purchase":

        case "equip_weapon":

            handleGameAction(
                ws,
                message
            );

            break;

        default:

            sendError(

                ws,

                "Unknown game action."
            );
    }
}

function validateClientMessage(message) {
    const isPoint = (x, y) => Number.isFinite(x) && Number.isFinite(y) &&
        Math.abs(x) <= 100000 && Math.abs(y) <= 100000;
    switch (message.type) {
        case "create_lobby":
            return typeof message.name === "string" && message.name.trim().length >= 1 && message.name.trim().length <= 80 ? null : "Lobby name must be 1–80 characters.";
        case "join_lobby": case "spectate":
            return typeof message.code === "string" && /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/i.test(message.code.trim()) ? null : "Invalid lobby code.";
        case "join_selected":
            return typeof message.lobbyId === "string" && /^\d{1,12}$/.test(message.lobbyId) && typeof message.code === "string" && /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/i.test(message.code.trim()) ? null : "Invalid lobby selection.";
        case "move":
            return ["up", "down", "left", "right"].includes(message.direction) ? null : "Invalid movement direction.";
        case "aim": case "shoot":
            return isPoint(message.x, message.y) ? null : "Aim coordinates must be finite numbers.";
        case "shop_purchase":
            return ["weapon", "mystery", "upgrade", "ammo", "health"].includes(message.itemType) &&
                (message.itemType !== "weapon" || (typeof message.weaponId === "string" && /^[a-z0-9_-]{1,40}$/.test(message.weaponId))) ? null : "Invalid purchase request.";
        case "equip_weapon":
            return typeof message.weaponId === "string" && /^[a-z0-9_-]{1,40}$/.test(message.weaponId) ? null : "Invalid weapon.";
        case "start_solo": case "list_lobbies": case "open_shop": case "close_shop":
        case "reload": case "skip_intermission": case "solo_restart": case "leave_solo": case "start_game":
        case "restart_game": case "leave_lobby":
            return null;
        default:
            return "Unknown game action.";
    }
}

// ==========================================
// CENTRALIZED GAME LOOP
// ==========================================

// Update all independent matches
function updateLobbies(

    now = Date.now(),

    deltaTime = 0.05

) {

    for (const lobby of lobbies.values()) {

        const previousPhase = lobby.lastPhase;

        // Update all gameplay systems:
        //
        // Zombies
        // Player health
        // Bullets
        // Weapon damage
        // Reloading
        // Round progression
        // Points and kills

        lobby.game.update(

            now,

            deltaTime
        );

        const currentPhase =
            lobby.game.phase;

        // Notify users when the game phase changes
        if (currentPhase !== previousPhase) {

            lobby.lastPhase = currentPhase;

            persistLobbyStatus(lobby, databaseStatus(currentPhase)).catch(error => {
                console.error(`Lobby status update failed for ${lobby.code}:`, error.message);
                for (const member of lobby.members.values()) {
                    sendError(member.ws, "Lobby status could not be saved. The match remains active.");
                }
            });

            updateLobby(lobby);

            // Notify everyone when all players die
            if (currentPhase === "gameover") {

                broadcastLobby(lobby, {

                    type: "game_over",

                    round: lobby.game.round,

                    players:
                        lobby.game.getState().players
                });
            }
        }

        if (currentPhase === "gameover" && !lobby.matchSaved) {
            saveMatchResult(lobby).catch(error => {
                console.error(`Match history save failed for ${lobby.code}:`, error.message);
                for (const member of lobby.members.values()) sendError(member.ws, "Match ended, but its history could not be saved yet.");
            });
        }

        // Broadcast active matches and final game state
        if (currentPhase !== "waiting") {

            broadcastGameState(lobby);
        }
    }

    for (const solo of soloGames.values()) {
        solo.game.update(now, deltaTime);
        if (solo.game.phase === "gameover" && !solo.matchSaved) {
            saveMatchResult(solo).catch(error => {
                console.error(`Solo match history save failed for ${solo.userId}:`, error.message);
                sendError(solo.ws, "Match ended, but its history could not be saved yet.");
            });
        }
        solo.lastPhase = solo.game.phase;
        sendSoloState(solo);
    }
}

// ==========================================
// EXPORT LOBBY FUNCTIONS
// ==========================================

// Export functions for server.js
module.exports = {

    handleLobbyMessage,

    leaveLobby,
    handleDisconnect,

    updateLobbies,
    resumeMembership,
    restoreWaitingLobbies,
    validateClientMessage,

    getLobby,

    soloGames,

    lobbies
};