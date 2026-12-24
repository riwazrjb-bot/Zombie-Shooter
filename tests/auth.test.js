"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const argon2 = require("argon2");

const passwordHash = argon2.hash("correct horse battery");
const userRecord = { id: 42, username: "operator", password_hash: null };
const usersPath = require.resolve("../db/users");
require.cache[usersPath] = {
    id: usersPath, filename: usersPath, loaded: true,
    exports: {
        findUserByUsername: async name => name === userRecord.username ? { ...userRecord, password_hash: await passwordHash } : null,
        createUser: async (username, hash) => ({ id: 43, username, password_hash: hash })
    }
};
const auth = require("../route/auth");

function invoke(path, body, ip = "198.51.100.1") {
    const route = auth.stack.find(layer => layer.route?.path === path).route.stack[0].handle;
    const result = { status: 200, body: null, headers: {} };
    const res = {
        status(code) { result.status = code; return this; },
        json(value) { result.body = value; return this; },
        set(name, value) { result.headers[name.toLowerCase()] = value; return this; }
    };
    const req = {
        body, ip, socket: { remoteAddress: ip },
        session: {
            regenerate(callback) { callback(); },
            save(callback) { callback(); }
        }
    };
    return new Promise((resolve, reject) => {
        const next = error => error ? reject(error) : resolve(result);
        Promise.resolve(route(req, res, next)).then(() => resolve(result), reject);
    });
}

test("unknown username and wrong password return the same 401", async () => {
    const missing = await invoke("/login", { username: "missing-user", password: "bad password" }, "198.51.100.11");
    const wrong = await invoke("/login", { username: "operator", password: "wrong password" }, "198.51.100.12");
    assert.equal(missing.status, 401);
    assert.equal(wrong.status, 401);
    assert.deepEqual(missing.body, { error: "Invalid username or password." });
    assert.deepEqual(wrong.body, { error: "Invalid username or password." });
});

test("repeated failed logins return HTTP 429", async () => {
    for (let i = 0; i < 8; i++) {
        const response = await invoke("/login", { username: "operator", password: "wrong" }, "198.51.100.20");
        assert.equal(response.status, 401);
    }
    const response = await invoke("/login", { username: "operator", password: "wrong" }, "198.51.100.20");
    assert.equal(response.status, 429);
    assert.ok(response.headers["retry-after"]);
});

test("valid credentials still establish an authenticated session", async () => {
    const response = await invoke("/login", { username: "operator", password: "correct horse battery" });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { success: "login successful" });
});

test("invalid authentication input is rejected before database access", async () => {
    const shortPassword = await invoke("/register", { username: "valid_name", password: "short" }, "198.51.100.30");
    const malformedLogin = await invoke("/login", { username: "", password: "anything" }, "198.51.100.31");
    assert.equal(shortPassword.status, 400);
    assert.equal(malformedLogin.status, 400);
});

