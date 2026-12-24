
// app.js - Zombie Survival M4 frontend

"use strict";

// ==========================================
// HTML ELEMENTS
// ==========================================

const $ = id => document.getElementById(id);

const login = $("login");
const mainMenuScreen = $("mainMenuScreen");
const lobbyBrowserScreen = $("lobbyBrowserScreen");
const settingsScreen = $("settingsScreen");
const lobbyScreen = $("lobbyScreen");
const gameScreen = $("gameScreen");

const form = $("auth-form");
const username = $("username");
const password = $("password");
const errorBox = $("error");

const canvas = $("game");
const ctx = canvas.getContext("2d");

const pauseMenu = $("pauseMenu");
const gameOverScreen = $("gameOverScreen");

const purchaseNotification = $("purchaseNotification");
const weaponShop = $("weaponShop");

// ==========================================
// CLIENT STATE
// ==========================================

let socket = null;

let myId = null;
let myUsername = null;

let lobbyCode = null;
let lobbyRole = null;
let lobbyData = null;
let lobbyName = null;
let gameMode = "none";
let selectedLobby = null;
let browserRefreshTimer = null;

let gameState = null;

let currentScreen = "login";
let currentRound = 0;
let currentPhase = "waiting";

let spectatingId = null;

let announcementTimer = null;
let purchaseNotificationTimer = null;
let reconnectTimer = null;

let mouseDown = false;
let loggingOut = false;

const keys = new Set();

const mouse = {
    x: 320,
    y: 240
};

const directions = {
    w: "up",
    a: "left",
    s: "down",
    d: "right",

    arrowup: "up",
    arrowleft: "left",
    arrowdown: "down",
    arrowright: "right"
};

// ==========================================
// SCREEN MANAGEMENT
// ==========================================

// Show only the selected screen
function showScreen(screen) {

    currentScreen = screen;

    login.hidden = screen !== "login";
    mainMenuScreen.hidden = screen !== "mainMenu";
    lobbyBrowserScreen.hidden = screen !== "browser";
    settingsScreen.hidden = screen !== "settings";
    lobbyScreen.hidden = screen !== "lobby";
    gameScreen.hidden = screen !== "game";
    if (screen !== "browser") {
        $("createLobbyDialog").hidden = true;
        $("joinLobbyDialog").hidden = true;
    }

    keys.clear();
    mouseDown = false;

    pauseMenu.hidden = true;
    gameOverScreen.hidden = true;

    purchaseNotification.hidden = true;
    if (weaponShop) weaponShop.hidden = true;

    clearTimeout(purchaseNotificationTimer);
    clearTimeout(announcementTimer);

    $("roundAnnouncement").hidden = true;
}

// Display a message on the current screen
function showMessage(message) {

    if (currentScreen === "game") {

        $("gameMessage").textContent = message;

    } else if (currentScreen === "lobby") {

        $("lobbyMessage").textContent = message;

    } else if (currentScreen === "browser") {

        $("browserMessage").textContent = message;

    } else if (currentScreen === "mainMenu") {

        $("mainMenuMessage").textContent = message;

    } else {

        errorBox.textContent = message;
    }
}

// ==========================================
// HTTP AND AUTHENTICATION
// ==========================================

// Send an HTTP request to the server
async function api(url, options = {}) {

    const response = await fetch(url, {

        credentials: "same-origin",

        ...options
    });

    const data = await response.json().catch(
        () => ({})
    );

    if (!response.ok) {

        throw new Error(

            data.error ||
            data.message ||
            `Request failed: ${response.status}`
        );
    }

    return data;
}

// Handle login and registration
form.addEventListener("submit", async event => {

    event.preventDefault();

    const action =
        event.submitter?.value || "login";

    const account = username.value.trim();
    const secret = password.value;

    errorBox.textContent = "";

    if (!account || secret.length < 8) {

        errorBox.textContent =
            "Enter a username and password of at least 8 characters.";

        return;
    }

    const buttons = form.querySelectorAll("button");

    for (const button of buttons) {

        button.disabled = true;
    }

    try {

        const options = {

            method: "POST",

            headers: {
                "Content-Type": "application/json"
            },

            body: JSON.stringify({

                username: account,

                password: secret
            })
        };

        // Create a new account if requested
        if (action === "register") {

            await api(
                "/api/auth/register",
                options
            );
        }

        // Authenticate the user
        await api(
            "/api/auth/login",
            options
        );

        // Retrieve the authenticated profile
        const profile = await api("/api/profile");

        password.value = "";

        enterMainMenu(profile);

    } catch (error) {

        errorBox.textContent = error.message;

    } finally {

        for (const button of buttons) {

            button.disabled = false;
        }
    }
});

// Enter the lobby after authentication
function enterMainMenu(profile) {

    myId = String(profile.userId);

    myUsername =
        profile.username || `Player ${myId}`;

    $("playerName").textContent = myUsername;
    $("menuPlayerName").textContent = myUsername;
    $("browserPlayerName").textContent = myUsername;

    resetLobby();

    gameMode = "none";
    showScreen("mainMenu");

    showMessage("Connecting to server...");

    connect();
}

// Check whether the browser has a valid session
async function checkSession() {

    try {

        const profile = await api("/api/profile");

        if (profile.userId != null) {

            enterMainMenu(profile);
        }

    } catch {

        showScreen("login");
    }
}

// Log out the current user
async function logout() {

    if (loggingOut) return;

    loggingOut = true;

    keys.clear();
    mouseDown = false;

    clearTimeout(reconnectTimer);

    try {

        await api("/api/auth/logout", {

            method: "POST"
        });

        const oldSocket = socket;

        socket = null;

        if (
            oldSocket &&
            oldSocket.readyState < WebSocket.CLOSING
        ) {

            oldSocket.close();
        }

        myId = null;
        myUsername = null;
        gameMode = "none";
        selectedLobby = null;
        clearInterval(browserRefreshTimer);

        resetLobby();

        password.value = "";

        showScreen("login");

        errorBox.textContent =
            "Logged out successfully.";

    } catch (error) {

        showMessage(error.message);

        if (!socket && myId !== null) {

            connect();
        }

    } finally {

        loggingOut = false;
    }
}

// ==========================================
// WEBSOCKET COMMUNICATION
// ==========================================

// Send a message to the central server
function send(message) {

    if (
        !socket ||
        socket.readyState !== WebSocket.OPEN
    ) {

        showMessage(
            "Not connected to the server."
        );

        return false;
    }

    socket.send(JSON.stringify(message));

    return true;
}

// Establish an authenticated WebSocket connection
function connect() {

    if (
        socket &&
        socket.readyState < WebSocket.CLOSING
    ) {

        return;
    }

    clearTimeout(reconnectTimer);

    const protocol = location.protocol === "https:"
        ? "wss:"
        : "ws:";

    const ws = new WebSocket(
        `${protocol}//${location.host}/ws`
    );

    socket = ws;

    ws.addEventListener("open", () => {

        if (socket !== ws) return;

        showMessage(
            "Connected to the survival server."
        );
        if (currentScreen === "browser") refreshLobbyList();
    });

    ws.addEventListener("message", event => {

        if (socket !== ws) return;

        try {

            const message = JSON.parse(event.data);

            handleMessage(message);

        } catch (error) {

            console.error(
                "Unable to process server message:",
                error
            );
        }
    });

    ws.addEventListener("close", async () => {

        if (socket !== ws) return;

        socket = null;

        keys.clear();
        mouseDown = false;

        if (loggingOut) return;

        try {

            await api("/api/profile");

            if (loggingOut || myId === null) return;

            showMessage(
                "Disconnected. Reconnecting..."
            );

            reconnectTimer = setTimeout(() => {

                if (
                    myId !== null &&
                    socket === null &&
                    currentScreen !== "login" &&
                    !loggingOut
                ) {

                    connect();
                }

            }, 1500);

        } catch {

            myId = null;
            myUsername = null;

            showScreen("login");

            errorBox.textContent =
                "Session ended or server unavailable. Please log in again.";
        }
    });

    ws.addEventListener("error", () => {

        if (socket !== ws) return;

        showMessage(
            "WebSocket connection error."
        );
    });
}

// Process messages received from the server
function handleMessage(message) {
    if (!message || typeof message !== "object") return;
    switch (message.type) {
        case "welcome":
            myId = String(message.id);
            myUsername = message.username;
            $("playerName").textContent = myUsername;
            $("menuPlayerName").textContent = myUsername;
            $("browserPlayerName").textContent = myUsername;
            break;
        case "lobby_list":
            renderPublicLobbies(message.lobbies || []);
            $("browserMessage").textContent = `${message.lobbies?.length || 0} lobby/lobbies available.`;
            break;
        case "lobby_created":
            clearInterval(browserRefreshTimer);
            gameMode = "multi";
            lobbyCode = message.code;
            lobbyName = message.name;
            lobbyRole = message.role;
            $("createLobbyDialog").hidden = true;
            showScreen("lobby");
            showMessage("Lobby created. Share its access code with invited players.");
            break;
        case "lobby_joined":
            clearInterval(browserRefreshTimer);
            gameMode = "multi";
            lobbyCode = message.code;
            lobbyRole = message.role;
            $("joinLobbyDialog").hidden = true;
            if (message.status === "waiting") showScreen("lobby");
            else enterGame();
            showMessage(lobbyRole === "spectator" ? "Joined as a spectator." : "Joined lobby.");
            break;
        case "lobby_update":
            if (message.code !== lobbyCode) return;
            lobbyData = message;
            lobbyName = message.name;
            renderLobby(message);
            break;
        case "game_started":
            if (message.code !== lobbyCode) return;
            gameMode = "multi";
            currentRound = 0;
            currentPhase = "waiting";
            gameState = null;
            spectatingId = null;
            enterGame();
            break;
        case "solo_started":
            gameMode = "solo";
            lobbyCode = null;
            lobbyName = "Single Player";
            lobbyRole = "player";
            lobbyData = null;
            $("returnLobbyButton").textContent = "RETURN TO MAIN MENU";
            spectatingId = null;
            enterGame();
            break;
        case "solo_left":
            gameMode = "none";
            resetLobby();
            showScreen("mainMenu");
            break;
        case "state":
            if (message.mode === "solo") {
                if (gameMode !== "solo") gameMode = "solo";
            } else if (message.code !== lobbyCode) return;
            gameState = message;
            if (message.phase !== "waiting") {
                if (currentScreen !== "game") enterGame();
                updateHUD(message);
                updateAnnouncements(message);
                drawGame(message);
                if (message.phase === "gameover") displayGameOver(message);
            }
            break;
        case "purchase_result":
            if (currentScreen === "game") showPurchaseNotification(message);
            break;
        case "game_over":
            if (currentScreen === "game") displayGameOver(message);
            break;
        case "lobby_left":
            clearInterval(browserRefreshTimer);
            gameMode = "none";
            resetLobby();
            showScreen("browser");
            clearInterval(browserRefreshTimer);
            refreshLobbyList();
            showMessage("You left the lobby.");
            break;
        case "lobby_closed":
            clearInterval(browserRefreshTimer);
            gameMode = "none";
            resetLobby();
            showScreen("browser");
            clearInterval(browserRefreshTimer);
            refreshLobbyList();
            showMessage(message.message);
            break;
        case "error":
            showMessage(message.message);
            $("joinLobbyError").textContent = message.message;
            $("createLobbyError").textContent = message.message;
            break;
        default:
            console.log("Unknown message:", message);
    }
}

// ==========================================
// PRIVATE LOBBY MANAGEMENT
// ==========================================

// Clear the previous lobby information
function resetLobby() {

    lobbyCode = null;
    lobbyName = null;
    lobbyRole = null;
    lobbyData = null;
    lobbyName = null;

    gameState = null;

    spectatingId = null;

    currentRound = 0;
    currentPhase = "waiting";

    keys.clear();
    mouseDown = false;

    clearTimeout(announcementTimer);
    clearTimeout(purchaseNotificationTimer);

    purchaseNotification.hidden = true;

    $("lobbyCode").textContent = "------";
    $("copyCodeButton").disabled = true;

    $("lobbyStatus").textContent =
        "NOT IN LOBBY";

    $("lobbyPlayerCount").textContent = "0";

    $("spectatorCount").textContent = "0";

    $("lobbyPlayers").replaceChildren();

    // Restore four empty player slots
    for (let i = 0; i < 4; i++) {

        const slot = document.createElement("div");

        slot.className =
            "player-slot empty-slot";

        slot.textContent =
            `SLOT 0${i + 1} — AVAILABLE`;

        $("lobbyPlayers").appendChild(slot);
    }

    $("lobbySpectators").replaceChildren();

    const empty = document.createElement("p");

    empty.className = "muted-text";

    empty.textContent =
        "No spectators connected.";

    $("lobbySpectators").appendChild(empty);

    $("startGameButton").hidden = true;

    $("leaveLobbyButton").hidden = true;
    $("lobbyTitle").textContent = "YOUR LOBBY";
    $("lobbyHostName").textContent = "—";
}

// Render the current waiting room from authenticated member updates.
function renderLobby(data) {
    $("lobbyCode").textContent = data.code;
    $("copyCodeButton").disabled = !data.code;
    $("lobbyTitle").textContent = data.name || "YOUR LOBBY";
    $("lobbyHostName").textContent = data.host || "—";
    $("lobbyStatus").textContent = data.status.toUpperCase();
    $("lobbyPlayerCount").textContent = data.players.length;
    $("spectatorCount").textContent = data.spectators.length;
    const playerList = $("lobbyPlayers");
    playerList.replaceChildren();
    for (let i = 0; i < 4; i++) {
        const player = data.players[i];
        const slot = document.createElement("div");
        slot.className = "player-slot";
        if (player) {
            const isHost = String(player.id) === String(data.hostId);
            slot.classList.toggle("host", isHost);
            const name = document.createElement("span");
            name.textContent = player.username + (String(player.id) === myId ? " (YOU)" : "");
            const role = document.createElement("span");
            role.textContent = isHost ? "HOST" : "READY";
            slot.append(name, role);
        } else {
            slot.classList.add("empty-slot");
            slot.textContent = `SLOT 0${i + 1} — AVAILABLE`;
        }
        playerList.appendChild(slot);
    }
    const spectatorList = $("lobbySpectators");
    spectatorList.replaceChildren();
    if (!data.spectators.length) {
        const empty = document.createElement("p");
        empty.className = "muted-text";
        empty.textContent = "No spectators connected.";
        spectatorList.appendChild(empty);
    } else {
        for (const spectator of data.spectators) {
            const slot = document.createElement("div");
            slot.className = "player-slot";
            slot.textContent = spectator.username;
            spectatorList.appendChild(slot);
        }
    }
    const isHost = String(data.hostId) === myId;
    $("startGameButton").hidden = !isHost || !["waiting", "interrupted"].includes(data.status);
    $("startGameButton").textContent = data.status === "interrupted" ? "RESTART INTERRUPTED MATCH" : "START GAME";
    $("restartGameButton").hidden = !isHost;
    $("leaveLobbyButton").hidden = false;
}

function renderPublicLobbies(items) {
    const list = $("publicLobbyList");
    list.replaceChildren();
    if (!items.length) {
        const empty = document.createElement("p");
        empty.className = "public-lobby-empty";
        empty.textContent = "No joinable lobbies are available. Create one or refresh later.";
        list.appendChild(empty);
        return;
    }
    for (const item of items) {
        const row = document.createElement("article");
        row.className = "public-lobby-row";
        const details = document.createElement("div");
        const title = document.createElement("h3");
        title.textContent = item.name;
        const host = document.createElement("p");
        host.textContent = `Hosted by ${item.host}`;
        details.append(title, host);
        const count = document.createElement("strong");
        count.textContent = `${item.playerCount}/${item.maxPlayers}`;
        const status = document.createElement("span");
        status.className = "lobby-row-status";
        status.textContent = item.status === "waiting" ? "Waiting" : item.status === "interrupted" ? "Interrupted" : "In Game";
        const button = document.createElement("button");
        button.className = "secondary-button";
        button.textContent = "ENTER CODE";
        button.addEventListener("click", () => {
            selectedLobby = item;
            $("selectedLobbyName").textContent = item.name;
            $("selectedLobbyHost").textContent = `Hosted by ${item.host} · ${item.playerCount}/${item.maxPlayers} · ${item.status === "waiting" ? "Waiting" : item.status === "interrupted" ? "Interrupted" : "In Game"}`;
            $("selectedLobbyCode").value = "";
            $("joinLobbyError").textContent = "";
            $("joinLobbyDialog").hidden = false;
            $("selectedLobbyCode").focus();
        });
        row.append(details, count, status, button);
        list.appendChild(row);
    }
}

function refreshLobbyList() {
    if (socket?.readyState !== WebSocket.OPEN) {
        $("browserMessage").textContent = "Connecting to server…";
        return;
    }
    send({ type: "list_lobbies" });
}

function openMultiplayerBrowser() {
    showScreen("browser");
    refreshLobbyList();
    clearInterval(browserRefreshTimer);
    browserRefreshTimer = setInterval(() => {
        if (currentScreen === "browser") refreshLobbyList();
    }, 15000);
}

$("multiplayerButton").addEventListener("click", openMultiplayerBrowser);
$("refreshLobbyListButton").addEventListener("click", refreshLobbyList);
$("browserBackButton").addEventListener("click", () => {
    clearInterval(browserRefreshTimer);
    showScreen("mainMenu");
});
$("openCreateLobbyButton").addEventListener("click", () => {
    $("newLobbyName").value = "";
    $("createLobbyError").textContent = "";
    $("createLobbyDialog").hidden = false;
    $("newLobbyName").focus();
});
$("cancelCreateLobbyButton").addEventListener("click", () => $("createLobbyDialog").hidden = true);
$("confirmCreateLobbyButton").addEventListener("click", () => {
    const name = $("newLobbyName").value.trim();
    if (!name || name.length > 80) {
        $("createLobbyError").textContent = "Enter a lobby name of 1–80 characters.";
        return;
    }
    send({ type: "create_lobby", name });
});
$("selectedLobbyCode").addEventListener("input", event => event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
$("directLobbyCode").addEventListener("input", event => event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
$("cancelSelectedJoinButton").addEventListener("click", () => $("joinLobbyDialog").hidden = true);
$("confirmSelectedJoinButton").addEventListener("click", () => {
    const code = $("selectedLobbyCode").value.trim().toUpperCase();
    if (!selectedLobby || code.length !== 6) {
        $("joinLobbyError").textContent = "Enter the six-character code for this lobby.";
        return;
    }
    send({ type: "join_selected", lobbyId: selectedLobby.id, code });
});
$("directJoinButton").addEventListener("click", () => {
    const code = $("directLobbyCode").value.trim().toUpperCase();
    if (code.length !== 6) {
        $("browserMessage").textContent = "Enter a six-character lobby code.";
        return;
    }
    send({ type: "join_lobby", code });
});

$("singlePlayerButton").addEventListener("click", () => send({ type: "start_solo" }));
$("mainMenuLogoutButton").addEventListener("click", logout);
$("lobbyLogoutButton").addEventListener("click", logout);
$("logoutButton").addEventListener("click", logout);

$("settingsButton").addEventListener("click", () => showScreen("settings"));
$("settingsBackButton").addEventListener("click", () => showScreen("mainMenu"));
const highContrastSetting = $("highContrastSetting");
highContrastSetting.checked = localStorage.getItem("zs-high-contrast") === "1";
document.body.classList.toggle("high-contrast", highContrastSetting.checked);
highContrastSetting.addEventListener("change", () => {
    document.body.classList.toggle("high-contrast", highContrastSetting.checked);
    localStorage.setItem("zs-high-contrast", highContrastSetting.checked ? "1" : "0");
});
const fullscreenButton = $("fullscreenButton");
fullscreenButton.addEventListener("click", async () => {
    try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
    } catch {
        showMessage("Fullscreen is unavailable in this browser.");
    }
});
document.addEventListener("fullscreenchange", () => {
    fullscreenButton.textContent = document.fullscreenElement ? "EXIT FULLSCREEN" : "ENTER FULLSCREEN";
});

$("copyCodeButton").addEventListener("click", async () => {
    if (!lobbyCode) return;
    const code = lobbyCode;
    try {
        await navigator.clipboard.writeText(code);
        showMessage("Access code copied.");
        return;
    } catch {
        // Older browsers and non-secure HTTP may need a selection fallback.
        const field = document.createElement("textarea");
        field.value = code;
        field.style.position = "fixed";
        field.style.opacity = "0";
        document.body.appendChild(field);
        field.select();
        let copied = false;
        try { copied = document.execCommand("copy"); } catch {} finally { field.remove(); }
        if (copied) showMessage("Access code copied.");
        else window.prompt("Copy your lobby code:", code);
    }
});
$("startGameButton").addEventListener("click", () => send({ type: "start_game" }));
$("leaveLobbyButton").addEventListener("click", () => send({ type: "leave_lobby" }));
$("leaveMatchButton").addEventListener("click", () => {
    if (gameMode === "solo") send({ type: "leave_solo" });
    else send({ type: "leave_lobby" });
});
$("returnLobbyButton").addEventListener("click", () => {
    if (gameMode === "solo") send({ type: "leave_solo" });
    else send({ type: "leave_lobby" });
});

// ==========================================
// GAMEPLAY SCREEN
// ==========================================

// Enter the active match
function enterGame() {

    showScreen("game");

    $("activeLobbyCode").textContent =
        gameMode === "solo" ? "SINGLE PLAYER" : lobbyCode || "------";
    $("matchTypeLabel").textContent = gameMode === "solo" ? "MODE:" : "LOBBY:";

    $("gameMessage").textContent = "";

    $("spectatorBanner").hidden =
        gameMode === "solo" || lobbyRole !== "spectator";

    if (gameState) {

        drawGame(gameState);
    }
}

// Find the authenticated user's character
function getMyPlayer() {

    return gameState?.players.find(

        player => String(player.id) === myId
    );
}

// Check whether the player can perform actions
function canPlay() {

    const player = getMyPlayer();

    return (

        currentScreen === "game" &&

        lobbyRole === "player" &&

        player?.alive === true &&

        pauseMenu.hidden &&

        gameOverScreen.hidden &&
        weaponShop.hidden &&

        (
            gameState.phase === "active" ||
            gameState.phase === "intermission"
        ) &&

        socket?.readyState === WebSocket.OPEN
    );
}

// ==========================================
// SPECTATOR MODE
// ==========================================

// Check whether the user is watching the match
function isWatching() {

    if (gameMode === "solo") return false;

    return (

        lobbyRole === "spectator" ||

        getMyPlayer()?.alive === false
    );
}

// Get living players available to spectate
function getSpectatablePlayers() {

    return gameState?.players.filter(

        player => player.alive

    ) || [];
}

// Get the currently watched player
function getSpectatedPlayer() {

    const players = getSpectatablePlayers();

    if (players.length === 0) {

        spectatingId = null;

        return null;
    }

    let player = players.find(

        p => String(p.id) === spectatingId
    );

    // Automatically switch if the watched player dies
    if (!player) {

        player = players[0];

        spectatingId = String(player.id);
    }

    return player;
}

// Switch between surviving players
function switchSpectatedPlayer(direction) {

    if (!isWatching()) return;

    const players = getSpectatablePlayers();

    if (players.length === 0) return;

    const current = getSpectatedPlayer();

    let index = players.findIndex(

        player =>
            String(player.id) === String(current?.id)
    );

    index = (

        index +

        direction +

        players.length

    ) % players.length;

    spectatingId = String(players[index].id);

    if (gameState) {

        updateHUD(gameState);

        drawGame(gameState);
    }
}

// Spectator navigation buttons
$("previousPlayerButton").addEventListener(
    "click",
    () => switchSpectatedPlayer(-1)
);

$("nextPlayerButton").addEventListener(
    "click",
    () => switchSpectatedPlayer(1)
);

// ==========================================
// GAMEPLAY HUD
// ==========================================

// Update health, ammunition, weapons and statistics
function updateHUD(state) {

    $("roundNumber").textContent =
        String(state.round).padStart(2, "0");

    $("zombieCount").textContent =
        state.zombiesRemaining;

    $("activeLobbyCode").textContent =
        state.code;

    const phaseNames = {

        waiting: "WAITING FOR HOST",

        active: "SURVIVE THE HORDE",

        intermission: "PREPARE FOR THE NEXT WAVE",

        gameover: "MISSION FAILED"
    };

    $("gamePhase").textContent =

        phaseNames[state.phase] || state.phase;

    const skip = $("skipIntermissionButton");
    const living = state.players.filter(p => p.alive);
    const votes = state.skipVotes || [];
    skip.hidden = state.phase !== "intermission" || !getMyPlayer()?.alive || lobbyRole !== "player";
    skip.disabled = votes.includes(myId);
    skip.textContent = gameMode === "solo" ? "SKIP INTERMISSION" : `SKIP INTERMISSION (${votes.length}/${living.length})`;
    const watching = isWatching();
    if (watching) weaponShop.hidden = true;

    // Show either personal or spectated statistics
    const player = watching

        ? getSpectatedPlayer()

        : getMyPlayer();

    if (player) {

        // Health
        $("healthValue").textContent =
            Array.from({length: 3}, (_, i) => i < player.hearts ? "♥" : "♡").join(" ");

        // Points and kills
        $("pointsValue").textContent =
            player.coins.toLocaleString();

        $("killsValue").textContent =
            player.kills;

        // Ammunition
        $("ammoValue").textContent =
            player.ammo;

        $("reserveAmmoValue").textContent =
            player.reserveAmmo;

        // Current weapon
        const weapon = player.weapon;

        $("weaponName").textContent =

            weapon?.name?.toUpperCase() ||

            "PISTOL";

        $("weaponName").style.color =

            player.upgraded

                ? "#e5c36a"

                : weapon?.color || "#e5e5df";

        // Display weapon damage
        $("weaponDamage").textContent =

            `DAMAGE: ${weapon?.damage ?? 25}`;

        // Show the Pack-a-Punch indicator
        $("weaponUpgradeBadge").hidden =
            !player.upgraded;

        // Reloading status
        $("reloadStatus").textContent =

            player.reloading

                ? "RELOADING..."

                : player.ammo === 0

                    ? player.reserveAmmo === 0

                        ? "NO AMMUNITION"

                        : watching

                            ? "OUT OF AMMO"

                            : "OUT OF AMMO — PRESS R"

                    : "";

    } else {

        // No surviving player is available to watch
        $("healthValue").textContent = "--";

        $("pointsValue").textContent = "--";

        $("killsValue").textContent = "--";

        $("ammoValue").textContent = "--";

        $("reserveAmmoValue").textContent = "--";

        $("weaponName").textContent = "--";

        $("weaponName").style.color = "#969b90";

        $("weaponDamage").textContent = "DAMAGE: --";

        $("weaponUpgradeBadge").hidden = true;

        $("reloadStatus").textContent = "";
    }

    // Update spectator information
    $("spectatorBanner").hidden = !watching;

    if (watching) {

        $("spectatingName").textContent =

            player

                ? `WATCHING: ${player.username}`

                : "No surviving players.";

        const multiplePlayers =

            getSpectatablePlayers().length > 1;

        $("previousPlayerButton").disabled =
            !multiplePlayers;

        $("nextPlayerButton").disabled =
            !multiplePlayers;
    }

    updateSquad(state.players);
    if (!weaponShop.hidden) renderWeaponShop(state);
}

// Display the squad's live statistics
function updateSquad(players) {

    const squadList = $("squadList");

    squadList.replaceChildren();

    for (const player of players) {

        const member = document.createElement("div");

        member.className = "squad-member";

        if (!player.alive) {

            member.classList.add("dead");
        }

        if (
            isWatching() &&
            String(player.id) === spectatingId
        ) {

            member.classList.add("watched");
        }

        // Username
        const name = document.createElement("p");

        name.className = "member-name";

        name.textContent =

            player.username +

            (String(player.id) === myId
                ? " (YOU)"
                : "");

        // Health
        const health = document.createElement("p");

        health.textContent =

            player.alive

                ? `Hearts: ${"♥".repeat(player.hearts)}${"♡".repeat(3 - player.hearts)}`

                : "ELIMINATED";

        // Points
        const points = document.createElement("p");

        points.textContent =
            `Coins: ${player.coins}`;

        // Kills
        const kills = document.createElement("p");

        kills.textContent =
            `Kills: ${player.kills}`;

        // Equipped weapon
        const weapon = document.createElement("p");

        weapon.textContent =

            `Weapon: ${player.weapon?.name || "Pistol"}`;

        if (player.upgraded) {

            weapon.style.color = "#e5c36a";
        }

        // Ammunition
        const ammo = document.createElement("p");

        ammo.textContent =

            `Ammo: ${player.ammo} / ${player.reserveAmmo}`;

        member.append(

            name,

            health,

            points,

            kills,

            weapon,

            ammo
        );

        squadList.appendChild(member);
    }
}

// ==========================================
// WEAPON SHOP
// ==========================================

function renderWeaponShop(state) {
    if (!weaponShop || !state) return;
    const player = getMyPlayer();
    const list = $("weaponShopList");
    const services = $("weaponShopServices");
    if (!list || !services) return;
    $("shopCoins").textContent = player?.coins ?? 0;
    const signature = JSON.stringify({
        coins: player?.coins,
        health: player?.health,
        weaponId: player?.weaponId,
        upgraded: player?.upgraded,
        ammo: player?.ammo,
        reserveAmmo: player?.reserveAmmo,
        owned: player?.ownedWeapons
    });
    if (list.dataset.signature === signature) return;
    list.dataset.signature = signature;
    list.replaceChildren();

    for (const weapon of state.shop || []) {
        const owned = player?.ownedWeapons?.includes(weapon.id);
        const equipped = owned && player.weaponId === weapon.id;
        const card = document.createElement("article");
        card.className = `weapon-card${equipped ? " equipped" : ""}`;
        const art = document.createElement("div");
        art.className = `weapon-card-art weapon-art-${weapon.id}`;
        const image = document.createElement("img");
        const artwork = weapon.id === "rifle" ? "assault-rifle" : weapon.id;
        image.src = new URL(`assets/weapons/${artwork}.svg`, document.baseURI).href;
        image.alt = `${weapon.name} illustration`;
        image.loading = "eager";
        image.decoding = "async";
        image.addEventListener("error", () => {
            image.replaceWith(createWeaponFallback(weapon.id));
        }, { once: true });
        art.appendChild(image);
        if (equipped) {
            const badge = document.createElement("span");
            badge.className = "weapon-card-badge";
            badge.textContent = "EQUIPPED";
            art.appendChild(badge);
        }
        const content = document.createElement("div");
        content.className = "weapon-card-content weapon-card-info";
        const titleLine = document.createElement("div");
        titleLine.className = "weapon-card-title-line";
        const title = document.createElement("h3");
        title.textContent = weapon.name;
        const stats = document.createElement("div");
        stats.className = "weapon-card-stats";
        const damage = document.createElement("p");
        damage.textContent = `Damage: ${weapon.damage}`;
        const capacity = document.createElement("p");
        capacity.textContent = `Ammo: ${weapon.magazineSize} / ${weapon.reserveAmmo}`;
        stats.append(damage, capacity);
        titleLine.appendChild(title);
        content.append(titleLine, stats);
        const button = document.createElement("button");
        button.className = `weapon-card-button weapon-card-action${equipped ? " is-equipped" : ""}`;
        const insufficient = !owned && weapon.price != null && player && player.coins < weapon.price;
        button.textContent = equipped ? "EQUIPPED" : owned ? "EQUIP" : weapon.price == null ? "MYSTERY BOX ONLY" : insufficient ? "INSUFFICIENT COINS" : `BUY - ${weapon.price.toLocaleString()} COINS`;
        button.disabled = !player?.alive || equipped || (!owned && (weapon.price == null || insufficient));
        button.addEventListener("click", () => send(owned
            ? { type: "equip_weapon", weaponId: weapon.id }
            : { type: "shop_purchase", itemType: "weapon", weaponId: weapon.id }));
        card.append(art, content, button);
        list.appendChild(card);
    }

    const costs = state.shopItems || {};
    const ammoFull = player && player.weapon && player.reserveAmmo >= player.weapon.reserveAmmo;
    $("shopAmmoWeapon").textContent = player?.weapon?.name || "No weapon equipped";
    $("shopAmmoCount").textContent = player
        ? `${player.ammo} in magazine · ${player.reserveAmmo} / ${player.weapon?.reserveAmmo ?? 0} reserve`
        : "Ammunition unavailable";
    const ammoButton = $("refillAmmoButton");
    ammoButton.textContent = `REFILL AMMO - ${Number(costs.ammoRefill || 0).toLocaleString()} COINS`;
    ammoButton.disabled = !player?.alive || ammoFull || player.coins < costs.ammoRefill;
    const addService = (symbol, name, description, cost, label, disabled, action) => {
        const card = document.createElement("article");
        card.className = "shop-service-card";
        const icon = document.createElement("span");
        icon.className = "shop-service-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.textContent = symbol;
        const info = document.createElement("div");
        const title = document.createElement("h4");
        title.textContent = name;
        const copy = document.createElement("p");
        copy.textContent = description;
        info.append(title, copy);
        const button = document.createElement("button");
        button.className = "secondary-button";
        button.textContent = label === "UPGRADED"
            ? label
            : `${label} · ${cost.toLocaleString()} COINS`;
        button.disabled = disabled;
        button.addEventListener("click", action);
        card.append(icon, info, button);
        services.appendChild(card);
    };
    services.replaceChildren();
    addService("♥", "Health Pack", "Restore up to two hearts", costs.healthPack ?? 500, "BUY",
        !player?.alive || player.health >= (state.maxHealth ?? 3) || player.coins < (costs.healthPack ?? 500),
        () => send({ type: "shop_purchase", itemType: "health" }));
    addService("?", "Mystery Box", "Roll for a random unowned weapon", costs.mysteryBox, "ROLL",
        !player?.alive || player.coins < costs.mysteryBox || (player.ownedWeapons || []).filter(id => id !== "pistol").length >= 4,
        () => send({ type: "shop_purchase", itemType: "mystery" }));
    addService("✦", "Pack-a-Punch", "Upgrade your equipped weapon", costs.upgrade, player?.upgraded ? "UPGRADED" : "UPGRADE",
        !player?.alive || player?.upgraded || player.coins < costs.upgrade,
        () => send({ type: "shop_purchase", itemType: "upgrade" }));
}

function createWeaponFallback(weaponId) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 320 200");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `${weaponId} cartoon weapon`);
    const add = (tag, attrs) => {
        const node = document.createElementNS(ns, tag);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        svg.appendChild(node);
        return node;
    };
    const palette = { pistol: "#87958b", smg: "#68776b", rifle: "#828875", shotgun: "#8b6948", raygun: "#66745c" };
    const body = palette[weaponId] || "#87958b";
    add("path", { d: "M55 72h155q17 0 17 16v39H92l-10 32-25 10-14-12 13-37z", fill: body, stroke: "#111713", "stroke-width": 12, "stroke-linejoin": "round" });
    add("rect", { x: 205, y: 84, width: 72, height: 26, rx: 6, fill: "#303832", stroke: "#111713", "stroke-width": 9 });
    add("path", { d: "M113 127h37l-6 35-14 12h-28z", fill: "#4d5a4e", stroke: "#111713", "stroke-width": 8, "stroke-linejoin": "round" });
    add("path", { d: "M77 88h70", stroke: "#c5c9bd", "stroke-width": 7, "stroke-linecap": "round", opacity: ".75" });
    if (weaponId === "raygun") {
        add("circle", { cx: 226, cy: 97, r: 16, fill: "#65e5a1", stroke: "#111713", "stroke-width": 7 });
        add("circle", { cx: 226, cy: 97, r: 25, fill: "none", stroke: "#65e5a1", "stroke-width": 4, opacity: ".55" });
    } else {
        add("circle", { cx: 250, cy: 97, r: 5, fill: "#d8b36a" });
    }
    return svg;
}

function openWeaponShop() {
    if (!canPlay()) return;
    keys.clear();
    mouseDown = false;
    weaponShop.hidden = false;
    send({ type: "open_shop" });
    renderWeaponShop(gameState);
}

function closeWeaponShop() {
    if (weaponShop.hidden) return;
    weaponShop.hidden = true;
    send({ type: "close_shop" });
    keys.clear();
    mouseDown = false;
}

$("openShopButton")?.addEventListener("click", openWeaponShop);
$("closeShopButton")?.addEventListener("click", closeWeaponShop);
$("skipIntermissionButton").addEventListener("click", () => {
    if (canPlay() && gameState?.phase === "intermission") send({ type: "skip_intermission" });
});
$("refillAmmoButton")?.addEventListener("click", () => send({ type: "shop_purchase", itemType: "ammo" }));

// Display purchase success or failure
function showPurchaseNotification(result) {

    clearTimeout(purchaseNotificationTimer);

    purchaseNotification.classList.remove(

        "success",

        "error",

        "upgrade"
    );

    let title;

    if (result.success) {

        if (
            result.message?.startsWith("Pack-a-Punch:")
        ) {

            title = "WEAPON UPGRADED";

            purchaseNotification.classList.add(
                "upgrade"
            );

        } else {

            title = "PURCHASE SUCCESSFUL";

            purchaseNotification.classList.add(
                "success"
            );
        }

    } else {

        title = "PURCHASE FAILED";

        purchaseNotification.classList.add(
            "error"
        );
    }

    $("purchaseNotificationTitle").textContent =
        title;

    $("purchaseNotificationText").textContent =

        result.message || "Purchase processed.";

    purchaseNotification.hidden = false;

    purchaseNotificationTimer = setTimeout(() => {

        purchaseNotification.hidden = true;

    }, 3000);
}

// ==========================================
// ROUND ANNOUNCEMENTS
// ==========================================

// Display a temporary round announcement
function announce(title, message, duration = 2000) {

    clearTimeout(announcementTimer);

    $("announcementTitle").textContent = title;

    $("announcementText").textContent = message;

    $("roundAnnouncement").hidden = false;

    announcementTimer = setTimeout(() => {

        $("roundAnnouncement").hidden = true;

    }, duration);
}

// Detect round and phase changes
function updateAnnouncements(state) {

    if (state.round !== currentRound) {

        currentRound = state.round;

        announce(

            `ROUND ${state.round}`,

            "SURVIVE THE HORDE"
        );
    }

    if (

        state.phase === "intermission" &&

        currentPhase !== "intermission"

    ) {

        announce(

            "ROUND CLEARED",

            "Prepare for the next wave.",

            4000
        );
    }

    currentPhase = state.phase;
}

// ==========================================
// BUNKER MAP RENDERING
// ==========================================

// Draw the concrete floor
function drawFloor(map) {

    ctx.fillStyle = "#30372e";

    ctx.fillRect(
        0,
        0,
        map.width,
        map.height
    );

    const tileSize = 20;

    // Add variations to the floor tiles
    for (let y = 0; y < map.height; y += tileSize) {

        for (let x = 0; x < map.width; x += tileSize) {

            const variation =

                ((x * 13 + y * 7) % 17) / 100;

            ctx.fillStyle =

                `rgba(0, 0, 0, ${variation})`;

            ctx.fillRect(

                x,

                y,

                tileSize,

                tileSize
            );
        }
    }

    // Draw floor grid lines
    ctx.strokeStyle = "#41483b";

    ctx.lineWidth = 0.5;

    for (let x = 0; x <= map.width; x += tileSize) {

        ctx.beginPath();

        ctx.moveTo(x, 0);

        ctx.lineTo(x, map.height);

        ctx.stroke();
    }

    for (let y = 0; y <= map.height; y += tileSize) {

        ctx.beginPath();

        ctx.moveTo(0, y);

        ctx.lineTo(map.width, y);

        ctx.stroke();
    }
}

// Draw concrete bunker walls
function drawWalls(walls) {

    for (const wall of walls) {

        // Wall shadow
        ctx.fillStyle = "rgba(0, 0, 0, 0.45)";

        ctx.fillRect(

            wall.x + 4,

            wall.y + 4,

            wall.width,

            wall.height
        );

        // Concrete surface
        ctx.fillStyle = "#666e60";

        ctx.fillRect(

            wall.x,

            wall.y,

            wall.width,

            wall.height
        );

        // Wall outline
        ctx.strokeStyle = "#899180";

        ctx.lineWidth = 1;

        ctx.strokeRect(

            wall.x,

            wall.y,

            wall.width,

            wall.height
        );

        // Highlight
        ctx.fillStyle = "#a0a493";

        ctx.fillRect(

            wall.x,

            wall.y,

            wall.width,

            2
        );
    }
}

// Draw military supply crates
function drawCrates(obstacles) {

    for (const crate of obstacles) {

        // Crate shadow
        ctx.fillStyle = "rgba(0, 0, 0, 0.5)";

        ctx.fillRect(

            crate.x + 4,

            crate.y + 4,

            crate.width,

            crate.height
        );

        // Wooden surface
        ctx.fillStyle = "#655139";

        ctx.fillRect(

            crate.x,

            crate.y,

            crate.width,

            crate.height
        );

        ctx.strokeStyle = "#a18a60";

        ctx.lineWidth = 2;

        ctx.strokeRect(

            crate.x + 2,

            crate.y + 2,

            crate.width - 4,

            crate.height - 4
        );

        // Wooden support beams
        ctx.beginPath();

        ctx.moveTo(

            crate.x + 3,

            crate.y + 3
        );

        ctx.lineTo(

            crate.x + crate.width - 3,

            crate.y + crate.height - 3
        );

        ctx.moveTo(

            crate.x + crate.width - 3,

            crate.y + 3
        );

        ctx.lineTo(

            crate.x + 3,

            crate.y + crate.height - 3
        );

        ctx.stroke();
    }
}

// Label the different bunker rooms
function drawRoomLabels() {

    const labels = [

        {
            text: "STORAGE",
            x: 180,
            y: 145
        },

        {
            text: "ARMORY",
            x: 500,
            y: 150
        },

        {
            text: "STARTING ROOM",
            x: 180,
            y: 330
        },

        {
            text: "CORRIDOR",
            x: 470,
            y: 275
        },

        {
            text: "POWER ROOM",
            x: 490,
            y: 445
        }
    ];

    ctx.font = "bold 10px Arial";

    ctx.textAlign = "center";

    ctx.fillStyle = "#7e8776";

    for (const label of labels) {

        ctx.fillText(

            label.text,

            label.x,

            label.y
        );
    }
}

// Draw zombie spawn locations
function drawSpawnPoints(spawns) {

    for (const spawn of spawns) {

        ctx.beginPath();

        ctx.arc(

            spawn.x,

            spawn.y,

            12,

            0,

            Math.PI * 2
        );

        ctx.fillStyle =
            "rgba(150, 35, 25, 0.3)";

        ctx.fill();

        ctx.strokeStyle = "#a94a3c";

        ctx.lineWidth = 1;

        ctx.stroke();

        ctx.fillStyle = "#c65b4c";

        ctx.font = "bold 12px Arial";

        ctx.textAlign = "center";

        ctx.fillText(

            "X",

            spawn.x,

            spawn.y + 4
        );
    }
}

// Add dark lighting around the bunker
function drawLighting(map) {

    const gradient = ctx.createRadialGradient(

        map.width / 2,

        map.height / 2,

        50,

        map.width / 2,

        map.height / 2,

        map.width * 0.65
    );

    gradient.addColorStop(

        0,

        "rgba(0, 0, 0, 0)"
    );

    gradient.addColorStop(

        1,

        "rgba(0, 0, 0, 0.48)"
    );

    ctx.fillStyle = gradient;

    ctx.fillRect(

        0,

        0,

        map.width,

        map.height
    );
}

// ==========================================
// PLAYER GRAPHICS
// ==========================================

// Draw the player's equipped weapon
function drawEquippedWeapon(player) {

    const weaponId =
        player.weaponId || "pistol";

    const color = player.upgraded

        ? "#e5c36a"

        : player.weapon?.color || "#b2b5ac";

    ctx.fillStyle = color;

    switch (weaponId) {

        case "smg":

            ctx.fillRect(8, -4, 21, 8);

            ctx.fillRect(14, 4, 5, 5);

            ctx.fillStyle = "#30332e";

            ctx.fillRect(29, -2, 5, 4);

            break;

        case "rifle":

            ctx.fillRect(7, -4, 26, 8);

            ctx.fillRect(15, 4, 6, 6);

            ctx.fillStyle = "#30332e";

            ctx.fillRect(33, -2, 7, 4);

            break;

        case "shotgun":

            ctx.fillRect(7, -4, 31, 8);

            ctx.fillStyle = "#5f4932";

            ctx.fillRect(15, -4, 11, 8);

            ctx.fillStyle = color;

            ctx.fillRect(36, -3, 5, 6);

            break;

        case "raygun":

            ctx.fillRect(8, -6, 19, 12);

            ctx.fillStyle = "#394a3d";

            ctx.fillRect(12, -3, 12, 6);

            ctx.fillStyle = color;

            ctx.beginPath();

            ctx.arc(29, 0, 5, 0, Math.PI * 2);

            ctx.fill();

            break;

        default:

            // Starting pistol
            ctx.fillRect(8, -3, 18, 6);

            ctx.fillStyle = "#30332e";

            ctx.fillRect(21, -2, 7, 4);
    }

    // Gold highlight for upgraded weapons
    if (player.upgraded) {

        ctx.fillStyle = "#fff0bb";

        ctx.fillRect(10, -3, 12, 1);
    }
}

// Draw a top-down military operator
function drawPlayer(player) {

    const isMe = String(player.id) === myId;

    const isWatched =

        isWatching() &&

        String(player.id) === spectatingId;

    ctx.save();

    ctx.translate(player.x, player.y);

    // Draw eliminated players
    if (!player.alive) {

        ctx.fillStyle = "#632e28";

        ctx.beginPath();

        ctx.ellipse(

            0, 0, 13, 8,

            0, 0, Math.PI * 2
        );

        ctx.fill();

        ctx.restore();

        return;
    }

    // Rotate toward the aiming direction
    ctx.rotate(player.angle || 0);

    // Character shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";

    ctx.beginPath();

    ctx.ellipse(

        2, 4, 13, 11,

        0, 0, Math.PI * 2
    );

    ctx.fill();

    // Military uniform
    ctx.fillStyle = isMe

        ? "#527b82"

        : "#8a7950";

    ctx.fillRect(-9, -10, 18, 20);

    // Tactical vest
    ctx.fillStyle = "#343c30";

    ctx.fillRect(-7, -7, 12, 14);

    // Arms
    ctx.fillStyle = "#7b8068";

    ctx.fillRect(0, -13, 13, 5);

    ctx.fillRect(0, 8, 13, 5);

    // Helmet
    ctx.fillStyle = "#91977d";

    ctx.beginPath();

    ctx.arc(0, 0, 7, 0, Math.PI * 2);

    ctx.fill();

    ctx.strokeStyle = "#343b30";

    ctx.lineWidth = 2;

    ctx.stroke();

    // Draw the currently equipped weapon
    drawEquippedWeapon(player);

    ctx.restore();

    // Highlight the local or watched player
    if (isMe || isWatched) {

        ctx.beginPath();

        ctx.arc(

            player.x,

            player.y,

            15,

            0,

            Math.PI * 2
        );

        ctx.strokeStyle = isWatched

            ? "#d8b36a"

            : "#8fc8df";

        ctx.lineWidth = 1.5;

        ctx.stroke();
    }

    // Display username
    ctx.textAlign = "center";

    ctx.font = "bold 10px Arial";

    ctx.fillStyle = isMe

        ? "#a8d8ed"

        : "#e4c98b";

    ctx.fillText(

        player.username,

        player.x,

        player.y - 23
    );

}

// ==========================================
// ZOMBIE GRAPHICS
// ==========================================

// Draw a top-down zombie
function drawZombie(zombie, players) {

    let closest = null;

    let shortest = Infinity;

    // Determine which player the zombie faces
    for (const player of players) {

        if (!player.alive) continue;

        const distance = Math.hypot(

            player.x - zombie.x,

            player.y - zombie.y
        );

        if (distance < shortest) {

            shortest = distance;

            closest = player;
        }
    }

    const angle = closest

        ? Math.atan2(

            closest.y - zombie.y,

            closest.x - zombie.x
        )

        : 0;

    ctx.save();

    ctx.translate(zombie.x, zombie.y);

    ctx.rotate(angle);

    // Zombie shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.5)";

    ctx.beginPath();

    ctx.ellipse(

        2, 4, 12, 10,

        0, 0, Math.PI * 2
    );

    ctx.fill();

    // Torn clothing
    ctx.fillStyle = "#5a7046";

    ctx.fillRect(-9, -9, 18, 18);

    // Extended arms
    ctx.fillStyle = "#89966c";

    ctx.fillRect(3, -12, 14, 5);

    ctx.fillRect(3, 7, 14, 5);

    // Zombie head
    ctx.fillStyle = "#a3ad85";

    ctx.beginPath();

    ctx.arc(2, 0, 7, 0, Math.PI * 2);

    ctx.fill();

    // Glowing eyes
    ctx.fillStyle = "#e7a34a";

    ctx.fillRect(6, -4, 2, 2);

    ctx.fillRect(6, 2, 2, 2);

    ctx.restore();

    // Zombie health bar
    drawHealthBar(

        zombie.x - 16,

        zombie.y - 23,

        32,

        4,

        zombie.health / zombie.maxHealth,

        "#c94b3c"
    );
}

// Draw a reusable health bar
function drawHealthBar(
    x,
    y,
    width,
    height,
    fraction,
    color
) {

    fraction = Math.max(

        0,

        Math.min(1, fraction)
    );

    // Background
    ctx.fillStyle = "#151715";

    ctx.fillRect(

        x,

        y,

        width,

        height
    );

    // Remaining health
    ctx.fillStyle = color;

    ctx.fillRect(

        x,

        y,

        width * fraction,

        height
    );
}

// ==========================================
// BULLET GRAPHICS
// ==========================================

// Draw weapon-specific projectiles
function drawBullet(bullet) {

    const angle = Math.atan2(

        bullet.vy,

        bullet.vx
    );

    // Ray Gun projectiles appear green
    // Upgraded projectiles appear gold
    const color = bullet.color || "#ffdc91";
    const pelletRadius = bullet.isPellet ? 2.5 : color === "#65e5a1" ? 4 : 2;

    ctx.save();

    ctx.translate(bullet.x, bullet.y);

    ctx.rotate(angle);

    ctx.shadowColor = color;

    ctx.shadowBlur = bullet.isPellet ? 5 : 8;

    ctx.strokeStyle = color;

    ctx.lineWidth = 2;

    // Projectile trail
    ctx.beginPath();

    ctx.moveTo(bullet.isPellet ? -6 : -10, 0);

    ctx.lineTo(2, 0);

    ctx.stroke();

    // Projectile center
    ctx.fillStyle = color;

    ctx.beginPath();

    ctx.arc(

        0,

        0,

        pelletRadius,

        0,

        Math.PI * 2
    );

    ctx.fill();

    ctx.restore();
}

// Draw the custom aiming crosshair
function drawCrosshair() {

    if (!canPlay()) return;

    ctx.strokeStyle = "#e8e8df";

    ctx.lineWidth = 1;

    ctx.beginPath();

    ctx.moveTo(mouse.x - 7, mouse.y);

    ctx.lineTo(mouse.x - 3, mouse.y);

    ctx.moveTo(mouse.x + 3, mouse.y);

    ctx.lineTo(mouse.x + 7, mouse.y);

    ctx.moveTo(mouse.x, mouse.y - 7);

    ctx.lineTo(mouse.x, mouse.y - 3);

    ctx.moveTo(mouse.x, mouse.y + 3);

    ctx.lineTo(mouse.x, mouse.y + 7);

    ctx.stroke();
}

// ==========================================
// COMPLETE GAME RENDERING
// ==========================================

// Draw the authoritative game state
function drawGame(state) {

    if (!state?.map) return;

    const map = state.map;

    // Match canvas dimensions to the map
    if (

        canvas.width !== map.width ||

        canvas.height !== map.height

    ) {

        canvas.width = map.width;

        canvas.height = map.height;
    }

    ctx.clearRect(

        0,

        0,

        canvas.width,

        canvas.height
    );

    // Draw the bunker environment
    drawFloor(map);

    drawRoomLabels();

    drawSpawnPoints(map.zombieSpawns);

    drawWalls(map.walls);

    drawCrates(map.obstacles);

    drawLighting(map);

    // Draw collectible hearts above the bunker floor.
    for (const drop of state.heartDrops || []) {
        ctx.save();
        ctx.fillStyle = "#ff6666";
        ctx.shadowColor = "#ff4444";
        ctx.shadowBlur = 8;
        ctx.font = "bold 24px Arial";
        ctx.textAlign = "center";
        ctx.fillText("♥", drop.x, drop.y + 8);
        ctx.restore();
    }
    // Draw zombies
    for (const zombie of state.zombies) {

        drawZombie(zombie, state.players);
    }

    // Draw active and eliminated players
    for (const player of state.players) {

        drawPlayer(player);
    }

    // Draw all active projectiles
    for (const bullet of state.bullets) {

        drawBullet(bullet);
    }

    drawCrosshair();
}

// ==========================================
// MOUSE AIMING AND SHOOTING
// ==========================================

// Convert browser coordinates into map coordinates
function updateMouse(event) {

    const rect = canvas.getBoundingClientRect();

    if (rect.width === 0 || rect.height === 0) {

        return;
    }

    mouse.x =

        (event.clientX - rect.left) *

        canvas.width / rect.width;

    mouse.y =

        (event.clientY - rect.top) *

        canvas.height / rect.height;
}

// Track the mouse position
canvas.addEventListener("mousemove", event => {

    updateMouse(event);

    if (gameState) {

        drawGame(gameState);
    }
});

canvas.addEventListener("mousedown", event => {
    if (event.button !== 0 || !canPlay()) return;
    event.preventDefault();
    updateMouse(event);
    mouseDown = true;
    shoot();
});

window.addEventListener("mouseup", event => {
    if (event.button === 0) mouseDown = false;
});

canvas.addEventListener("mouseleave", () => {
    mouseDown = false;
});

// Prevent the browser context menu on the game map
canvas.addEventListener("contextmenu", event => {

    event.preventDefault();
});

// Send a shooting request
function shoot() {

    if (!canPlay()) return;

    send({

        type: "shoot",

        x: mouse.x,

        y: mouse.y
    });
}

// ==========================================
// KEYBOARD CONTROLS
// ==========================================

window.addEventListener("keydown", event => {

    if (currentScreen !== "game") return;

    const target = event.target;
    if (target instanceof HTMLElement && (
        target.isContentEditable || target.closest("input, textarea, select")
    )) return;

    const key = event.key.toLowerCase();

    // Open or close the match menu
    if (key === "escape") {

        event.preventDefault();

        if (!event.repeat) {

            if (!weaponShop.hidden) closeWeaponShop();

            toggleMenu();
        }

        return;
    }

    if (key === "b") {
        event.preventDefault();
        if (!event.repeat) {
            if (weaponShop.hidden) openWeaponShop();
            else closeWeaponShop();
        }
        return;
    }

    if (key === "t") {
        event.preventDefault();
        if (!event.repeat && canPlay() && gameState?.phase === "intermission") {
            send({ type: "skip_intermission" });
        }
        return;
    }

    if (target instanceof HTMLElement && target.closest("button, a, [role='button']")) return;

    // Spectator keyboard navigation
    if (

        isWatching() &&

        pauseMenu.hidden &&

        gameOverScreen.hidden

    ) {

        if (key === "arrowleft") {

            event.preventDefault();

            if (!event.repeat) {

                switchSpectatedPlayer(-1);
            }
        }

        if (key === "arrowright") {

            event.preventDefault();

            if (!event.repeat) {

                switchSpectatedPlayer(1);
            }
        }

        return;
    }

    if (!canPlay()) return;

    // Reload the equipped weapon
    if (key === "r") {

        event.preventDefault();

        if (!event.repeat) {

            send({

                type: "reload"
            });
        }

        return;
    }

    // Store currently pressed movement keys
    if (Object.hasOwn(directions, key)) {

        event.preventDefault();

        keys.add(key);
    }
});

// Remove released movement keys
window.addEventListener("keyup", event => {

    keys.delete(

        event.key.toLowerCase()
    );
});

// Stop movement and shooting when switching windows
window.addEventListener("blur", () => {

    keys.clear();

    mouseDown = false;
});

// Stop input when the browser tab becomes hidden
document.addEventListener("visibilitychange", () => {

    if (document.hidden) {

        keys.clear();

        mouseDown = false;
    }
});

// ==========================================
// CLIENT ACTION LOOP
// ==========================================

// Send movement and aiming requests to the server
setInterval(() => {

    if (!canPlay()) return;

    const activeDirections = [

        ...new Set(

            [...keys].map(

                key => directions[key]
            )
        )
    ];

    // Alternate movement directions
    if (activeDirections.length > 0) {

        const index =

            Math.floor(Date.now() / 50) %

            activeDirections.length;

        send({

            type: "move",

            direction: activeDirections[index]
        });
    }

    // Update the aiming direction
    send({

        type: "aim",

        x: mouse.x,

        y: mouse.y
    });

    if (mouseDown) shoot();
}, 50);

// ==========================================
// IN-GAME MENU
// ==========================================

// Open or close the match menu
function toggleMenu() {

    if (currentScreen !== "game") return;

    if (!gameOverScreen.hidden) return;

    pauseMenu.hidden = !pauseMenu.hidden;

    if (!weaponShop.hidden) closeWeaponShop();

    keys.clear();

    mouseDown = false;

}

// Menu button
$("menuButton").addEventListener(

    "click",

    toggleMenu
);

// Resume gameplay
$("resumeButton").addEventListener("click", () => {

    pauseMenu.hidden = true;

    keys.clear();

    mouseDown = false;

});

// ==========================================
// GAME OVER AND SCOREBOARD
// ==========================================

// Display the final match statistics
function displayGameOver(state) {

    keys.clear();

    mouseDown = false;

    pauseMenu.hidden = true;

    if (!weaponShop.hidden) closeWeaponShop();

    purchaseNotification.hidden = true;

    $("roundAnnouncement").hidden = true;

    gameOverScreen.hidden = false;

    $("finalRound").textContent = state.round;
    $("gameOverDescription").textContent = gameMode === "solo"
        ? "YOU WERE ELIMINATED"
        : "YOUR SQUAD HAS BEEN ELIMINATED";

    const scoreboard = $("finalScoreboard");

    scoreboard.replaceChildren();

    // Sort players by their final coin totals
    const sortedPlayers = [

        ...state.players

    ].sort(

        (a, b) => b.coins - a.coins
    );

    for (const player of sortedPlayers) {

        const row = document.createElement("div");

        row.className = "scoreboard-row";

        const name = document.createElement("strong");

        name.textContent = player.username;

        const score = document.createElement("span");

        score.textContent =

            `${player.coins.toLocaleString()} coins | ` +

            `${player.kills} kills`;

        const weapon = document.createElement("span");

        weapon.textContent =

            player.weapon?.name || "Pistol";

        if (player.upgraded) {

            weapon.style.color = "#e5c36a";
        }

        row.append(

            name,

            score,

            weapon
        );

        scoreboard.appendChild(row);
    }

    // Only the host can restart the match
    const isHost = gameMode === "solo" || String(lobbyData?.hostId) === myId;
    $("restartGameButton").hidden = !isHost;
    $("restartGameButton").textContent = gameMode === "solo" ? "RESTART SOLO MATCH" : "RESTART MATCH";
    $("returnLobbyButton").textContent = gameMode === "solo" ? "RETURN TO MAIN MENU" : "LEAVE TO LOBBY BROWSER";
}

// Restart the current match
$("restartGameButton").addEventListener(
    "click",
    () => {

        send({ type: gameMode === "solo" ? "solo_restart" : "restart_game" });
    }
);

// ==========================================
// INITIALIZE APPLICATION
// ==========================================

resetLobby();

checkSession();