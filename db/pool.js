const {Pool} = require('pg');

const pool = new Pool({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT),
    user: process.env.PGUSER,
    password: process.env.PGPASS,
    database: process.env.PGDATABASE

});

module.exports = pool;