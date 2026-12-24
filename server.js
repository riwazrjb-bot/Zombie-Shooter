
// server.js - Zombie Survival M4 multiplayer server

const http = require("http");
const express = require("express");
const expressSession = require("express-session");
const path = require("path");

const { WebSocket, WebSocketServer } = require("ws");

// Import the existing database and authentication system
const auth = require("./route/auth");
const pool = require("./db/pool");
const { loadWeaponConfigs } = require("./weapons");

// Import the new multiplayer lobby system
const {
    handleLobbyMessage,
    handleDisconnect,
    resumeMembership,
    restoreWaitingLobbies,
    updateLobbies
} = require("./lobby");

// Server configuration
const PORT = Number(process.env.BEPORT) || 3002;
const SECRET = process.env.SECRET;
const IS_PRODUCTION = process.env.NODE_ENV === "production";

// Make sure a session secret is configured
if (!SECRET || SECRET.length < 32) {
    throw new Error("Set a strong SECRET in your .env file.");
}

// Create the Express application and HTTP server
const app = express();
const server = http.createServer(app);

// Enable this only behind a trusted reverse proxy
if (process.env.TRUST_PROXY === "1") {
    app.set("trust proxy", 1);
}

// Allow Express to process JSON requests
app.use(express.json({ limit: "10kb" }));
app.use((error, req, res, next) => {
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
        return res.status(400).json({ error: "Invalid JSON request body." });
    }
    if (error?.type === "entity.too.large") return res.status(413).json({ error: "Request body is too large." });
    return next(error);
});

// Configure authenticated user sessions
const sessionStore = new expressSession.MemoryStore();

const sessionParser = expressSession({

    store: sessionStore,

    secret: SECRET,

    resave: false,
    saveUninitialized: false,

    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: IS_PRODUCTION,
        maxAge: 24 * 60 * 60 * 1000
    }
});

app.use(sessionParser);

// Create the WebSocket server
const wss = new WebSocketServer({

    noServer: true,

    // Limit the size of incoming messages
    maxPayload: 4096
});

// Close WebSocket connections belonging to a session
function closeSessionConnections(sessionId) {

    for (const ws of wss.clients) {

        if (ws.sessionId === sessionId) {

            ws.close(1008, "Session ended");
        }
    }
}

// Close existing game connections after successful logout
app.post("/api/auth/logout", (req, res, next) => {

    const sessionId = req.sessionID;

    res.once("finish", () => {

        if (res.statusCode >= 200 &&
            res.statusCode < 300) {

            closeSessionConnections(sessionId);
        }
    });

    next();
});

// Connect the existing authentication routes
app.use("/api/auth", auth);

// Retrieve information about the authenticated user
app.get("/api/profile", async (req, res) => {

    if (!req.session?.userId) {

        return res.status(401).json({
            error: "You are not logged in."
        });
    }

    try {

        // Retrieve the username from PostgreSQL
        const result = await pool.query(

            `SELECT id, username
             FROM users
             WHERE id = $1`,

            [req.session.userId]
        );

        const user = result.rows[0];

        if (!user) {

            return res.status(401).json({
                error: "User account not found."
            });
        }

        return res.json({

            userId: String(user.id),
            username: user.username
        });

    } catch (error) {

        console.error("Profile error:", error.message);

        return res.status(500).json({
            error: "Unable to retrieve profile."
        });
    }
});

// Serve the frontend HTML, CSS and JavaScript files
app.use(express.static(
    path.join(__dirname, "public")
));

// Reject an unauthorized WebSocket connection
function rejectConnection(socket, status) {

    socket.write(
        `HTTP/1.1 ${status}\r\n` +
        "Connection: close\r\n" +
        "Content-Length: 0\r\n\r\n"
    );

    socket.destroy();
}

// Authenticate WebSocket connections before accepting them
server.on("upgrade", (req, socket, head) => {

    socket.on("error", () => socket.destroy());

    // Only accept WebSocket connections at /ws
    if (req.url !== "/ws") {

        return rejectConnection(
            socket,
            "404 Not Found"
        );
    }

    // Check that the connection comes from our application
    const expectedOrigin =
        process.env.PUBLIC_ORIGIN ||
        `http://localhost:${PORT}`;

    if (req.headers.origin !== expectedOrigin) {

        return rejectConnection(
            socket,
            "403 Forbidden"
        );
    }

    // Read the user's login session
    sessionParser(req, {}, async error => {

        if (error) {

            return rejectConnection(
                socket,
                "500 Internal Server Error"
            );
        }

        // Reject users who are not authenticated
        if (!req.session?.userId) {

            return rejectConnection(
                socket,
                "401 Unauthorized"
            );
        }

        try {

            // Retrieve the authenticated user from PostgreSQL
            const result = await pool.query(

                `SELECT id, username
                 FROM users
                 WHERE id = $1`,

                [req.session.userId]
            );

            const user = result.rows[0];

            if (!user) {

                return rejectConnection(
                    socket,
                    "401 Unauthorized"
                );
            }

            if (socket.destroyed) return;

            // Accept the authenticated connection
            wss.handleUpgrade(
                req,
                socket,
                head,
                ws => {

                    // Store the verified database user information
                    ws.userId = String(user.id);
                    ws.username = user.username;
                    ws.sessionId = req.sessionID;

                    wss.emit("connection", ws, req);
                }
            );

        } catch (error) {

            console.error(
                "WebSocket authentication error:",
                error.message
            );

            rejectConnection(
                socket,
                "500 Internal Server Error"
            );
        }
    });
});

// Handle authenticated WebSocket connections
wss.on("connection", ws => {

    console.log(
        `Player connected: ${ws.username} (${ws.userId})`
    );

    // Used to detect disconnected clients
    ws.isAlive = true;

    // Track incoming message frequency
    ws.messageCount = 0;
    ws.messageWindow = Date.now();

    // Send the authenticated identity to the browser
    ws.send(JSON.stringify({

        type: "welcome",

        id: ws.userId,
        username: ws.username
    }));

    // Reattach an account to its existing in-memory member/state on reconnect.
    resumeMembership(ws);

    // Confirm that the client is still connected
    ws.on("pong", () => {

        ws.isAlive = true;
    });

    // Receive actions from the browser
    ws.on("message", data => {

        const now = Date.now();

        // Reset the message counter every second
        if (now - ws.messageWindow >= 1000) {

            ws.messageWindow = now;
            ws.messageCount = 0;
        }

        ws.messageCount++;

        // Prevent excessive incoming messages
        if (ws.messageCount > 120) {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "error", message: "Message rate limit exceeded. Slow down." }));
            }
            return;
        }

        try {

            // Convert the incoming message into an object
            const message = JSON.parse(
                data.toString()
            );

            // Send the action to the lobby manager
            handleLobbyMessage(ws, message).catch(error => {
                console.error("Lobby operation error:", error.message);
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: "error", message: "Lobby operation failed." }));
                }
            });

        } catch (error) {

            console.error(
                "Message error:",
                error.message
            );

            if (ws.readyState === WebSocket.OPEN) {

                ws.send(JSON.stringify({

                    type: "error",

                    message: "Invalid game message."
                }));
            }
        }
    });

    // Remove disconnected users from their lobbies
    ws.on("close", () => {

        console.log(
            `Player disconnected: ${ws.username}`
        );

        handleDisconnect(ws);
    });

    // Handle unexpected WebSocket errors
    ws.on("error", error => {

        console.error(
            "WebSocket error:",
            error.message
        );
    });
});

// Central game loop
// Update all independent matches 20 times per second
let lastUpdate = Date.now();

const gameLoop = setInterval(() => {

    const now = Date.now();

    // Calculate elapsed time in seconds
    const deltaTime = Math.min(
        (now - lastUpdate) / 1000,
        0.1
    );

    lastUpdate = now;

    try {

        // Update all lobbies, zombies, bullets and players
        updateLobbies(now, deltaTime);

    } catch (error) {

        console.error(
            "Game loop error:",
            error.message
        );
    }

}, 50);

// Check for disconnected clients and expired sessions
const heartbeat = setInterval(() => {

    for (const ws of wss.clients) {

        if (ws.readyState !== WebSocket.OPEN) {
            continue;
        }

        // Remove clients that stopped responding
        if (!ws.isAlive) {

            ws.terminate();
            continue;
        }

        ws.isAlive = false;
        ws.ping();

        // Verify that the login session still exists
        sessionStore.get(
            ws.sessionId,
            (error, session) => {

                if (
                    error ||
                    !session ||
                    String(session.userId) !== ws.userId
                ) {

                    ws.close(1008, "Session expired");
                }
            }
        );
    }

}, 30000);

// Return a message for unknown HTTP routes
app.use((req, res) => {

    res.status(404).json({

        error: "Not found."
    });
});

// Handle unexpected HTTP errors
app.use((error, req, res, next) => {

    console.error("Server error:", error.message);

    if (res.headersSent) return next(error);

    res.status(500).json({

        error: "Internal server error."
    });
});

// Start the multiplayer server
async function startServer() {

    try {

        // Load weapon balancing/configuration once at startup, not per tick.
        await loadWeaponConfigs(pool);

        // Verify PostgreSQL before starting the game
        await pool.query("SELECT 1");

        // Reconcile persisted waiting rooms; interrupted live matches are not resumed.
        await restoreWaitingLobbies();

        console.log("PostgreSQL connected successfully.");

        server.listen(PORT, "0.0.0.0", () => {

            console.log(
                `Zombie Survival M4 running on port ${PORT}`
            );

            console.log(
                `Open http://localhost:${PORT}`
            );

            console.log("Multiplayer lobby system ready.");
            console.log("Game loop running at 20 updates/sec.");
        });

    } catch (error) {

        console.error(
            "Unable to start server:",
            error.message
        );

        clearInterval(gameLoop);
        clearInterval(heartbeat);

        await pool.end().catch(() => {});

        process.exit(1);
    }
}

// Clean up when stopping the server
async function shutdown() {

    console.log("Shutting down Zombie Survival...");

    clearInterval(gameLoop);
    clearInterval(heartbeat);

    for (const ws of wss.clients) {

        ws.terminate();
    }

    server.close(async () => {

        await pool.end();

        process.exit(0);
    });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

startServer();
