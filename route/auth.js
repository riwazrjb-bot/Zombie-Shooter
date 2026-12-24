const {Router} = require('express');
const router = new Router();
const argon2 = require('argon2');
const {createUser, findUserByUsername} = require("../db/users");

const WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 8;
const MAX_REGISTRATIONS = 5;
const loginFailures = new Map();
const registrations = new Map();
const dummyHashPromise = argon2.hash("not-a-real-user-password");

function rateLimit(bucket, key, limit) {
    const now = Date.now();
    let entry = bucket.get(key);
    if (!entry || now >= entry.resetAt) {
        entry = { count: 0, resetAt: now + WINDOW_MS };
        bucket.set(key, entry);
    }
    if (entry.count >= limit) return Math.ceil((entry.resetAt - now) / 1000);
    entry.count++;
    return 0;
}

function retryAfter(bucket, key, limit) {
    const entry = bucket.get(key);
    if (!entry || Date.now() >= entry.resetAt || entry.count < limit) return 0;
    return Math.ceil((entry.resetAt - Date.now()) / 1000);
}

// req.ip respects Express's explicitly configured trusted proxy chain.
function clientIp(req) { return req.ip || req.socket?.remoteAddress || "unknown"; }

function cleanExpired(bucket) {
    if (bucket.size < 10000) return;
    const now = Date.now();
    for (const [key, value] of bucket) if (now >= value.resetAt) bucket.delete(key);
}

function limited(res, seconds) {
    res.set("Retry-After", String(seconds));
    return res.status(429).json({ error: "Too many attempts. Please try again later." });
}

router.post('/register', async (req, res,next) => {
    cleanExpired(registrations);
    const wait = rateLimit(registrations, clientIp(req), MAX_REGISTRATIONS);
    if (wait) return limited(res, wait);
    const {username, password} = req.body??{};
    if(typeof username!=='string'||
        username.length>50||
        !username.trim()||
        username.trim().length > 50 ||
        !/^[\p{L}\p{N}_.-]+$/u.test(username.trim()) ||
        typeof password!=='string'||
        password.length < 8 || password.length > 1024)
        {
            return res.status(400).json({error:'Invalid username or password'});
    }

    try {
        const passwordHash = await argon2.hash(password);
        const user = await createUser(username.trim(), passwordHash);
        res.status(201).json(user);
    }catch(err) {
        if(err.code==='23505'){
            return res.status(409).json({error:'Username already exists'});
        }
        next(err)
    }
})
router.post('/login', async (req, res,next) => {
    const {username, password} = req.body??{};
    if (typeof username!=='string'||
        !username.trim() || username.length > 50 ||
        typeof password!=='string' || password.length > 1024
    ){
        return res.status(400).json({error:'Invalid request'});
    }
    try{
        cleanExpired(loginFailures);
        const ip = clientIp(req);
        const accountKey = username.trim().toLowerCase();
        const ipKey = `ip:${ip}`;
        const accountLimitKey = `account:${ip}:${accountKey}`;
        const ipWait = retryAfter(loginFailures, ipKey, MAX_LOGIN_FAILURES * 3);
        const accountWait = retryAfter(loginFailures, accountLimitKey, MAX_LOGIN_FAILURES);
        if (ipWait || accountWait) return limited(res, Math.max(ipWait, accountWait));
        const user = await findUserByUsername(username.trim());
        // Always run Argon2 verification so unknown usernames follow a similar path.
        const hash = user?.password_hash || await dummyHashPromise;
        const isMatch = await argon2.verify(hash, password);
        if(!isMatch){
            rateLimit(loginFailures, ipKey, MAX_LOGIN_FAILURES * 3);
            rateLimit(loginFailures, accountLimitKey, MAX_LOGIN_FAILURES);
            return res.status(401).json({error:'Invalid username or password.'});
        }
        loginFailures.delete(accountLimitKey);
        req.session.regenerate((err)=>{
            if(err){
                return next(err);
            }
            req.session.userId = user.id;
            req.session.save((err)=>{
                if(err){
                    return next(err);
                }
                res.json({success:'login successful'});
            })
        })
    }catch(err){
        next(err);
    }
});

router.post('/logout',  (req, res,next) => {
    req.session.destroy((err)=>{
        if(err){
            return next(err);
        }
        res.clearCookie('connect.sid');
        res.json({message:'logout successful'});
    })
});
module.exports = router;
