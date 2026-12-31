require('dotenv').config();

// SSL is on unless DB_SSL=false (local Postgres). Set DB_SSL_CA to the provider's
// CA certificate to also verify the server; without it traffic is encrypted only.
const ca = process.env.DB_SSL_CA?.replace(/\\n/g, '\n');
const ssl = process.env.DB_SSL === 'false'
  ? false
  : { rejectUnauthorized: Boolean(ca), ...(ca && { ca }) };

module.exports = {
  HOST:     process.env.DB_HOST,
  USER:     process.env.DB_USER,
  PASSWORD: process.env.DB_PASSWORD,
  DB:       process.env.DB_NAME,
  PORT:     process.env.DB_PORT || 5432,
  dialect:  'postgres',
  pool: {
    max:     5,
    min:     0,
    acquire: 30000,
    idle:    10000,
  },
  dialectOptions: { ssl },
};
