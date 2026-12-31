require('dotenv').config();
const express      = require('express');
const http         = require('http');
const { Server }   = require('socket.io');
const cookieParser = require('cookie-parser');
const cors         = require('cors');
const db           = require('./api/models');

// ── Route imports ─────────────────────────────────────────────────────────
const authRoutes      = require('./api/routes/authRoutes');
const meetingRoutes   = require('./api/routes/meetingRoutes');
const recordingRoutes = require('./api/routes/recordingRoutes');
const teamRoutes      = require('./api/routes/teamRoutes');
const attachSignaling = require('./sockets/signaling');

// ── App Init ──────────────────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);

// ── CORS ──────────────────────────────────────────────────────────────────
const allowedOrigins = [
  'https://amigo-teal.vercel.app',
  'https://amigo-ashy-rho.vercel.app',
  'https://amigo-git-master-ravindu56s-projects.vercel.app',
  'https://amigo-df3s7ag6i-ravindu56s-projects.vercel.app',
  process.env.FRONTEND_URL,
  'http://localhost:5173',
  'http://localhost:3000',
  'http://localhost:4173',
].filter(Boolean);

app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Cookie'],
}));

app.use(express.json());
app.use(cookieParser());

// ── REST API Routes ───────────────────────────────────────────────────────
app.use('/api/auth',       authRoutes);
app.use('/api/meetings',   meetingRoutes);
app.use('/api/recordings', recordingRoutes);
app.use('/api/teams',      teamRoutes);

app.get('/', (req, res) => {
  res.json({ status: '✅ Amigo Backend is running!', version: '2.0' });
});

// ── Socket.IO — WebRTC Signaling ──────────────────────────────────────────
const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'OPTIONS'],
    credentials: true,
  },
  // CORS does not cover WebSocket upgrades. Without this check any website
  // could open a socket using a visitor's login cookie.
  allowRequest: (req, callback) => {
    const { origin } = req.headers;
    callback(null, !origin || allowedOrigins.includes(origin));
  },
});

attachSignaling(io);

// ── Database sync + Server start ──────────────────────────────────────────
// Creates missing tables only. Changes to existing columns need a migration.
db.sequelize.sync()
  .then(() => console.log('✅ Database synced.'))
  .catch(err => console.error('❌ DB sync failed:', err.message));

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`\n🚀 Amigo backend running on http://localhost:${PORT}`);
  console.log(`   Auth       → /api/auth`);
  console.log(`   Meetings   → /api/meetings`);
  console.log(`   Recordings → /api/recordings`);
  console.log(`   Teams      → /api/teams`);
});
