const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path'); // 🛠 Needed for file paths
require('dotenv').config();

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/user')
const playerRoutes = require('./routes/player');
const npcRoutes = require('./routes/npc');
const questionRoutes = require('./routes/question');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

mongoose.connect(process.env.MONGO_URI, {
    useNewUrlParser: true,
    useUnifiedTopology: true,
})
    .then(() => console.log("✅ MongoDB connected"))
    .catch(err => console.error("❌ MongoDB connection error:", err));

app.use('/api/auth', authRoutes);
app.use('/api/user', userRoutes);
app.use('/api/player', playerRoutes);
app.use('/api/npcs', npcRoutes);
app.use('/api/questions', questionRoutes);

app.use(express.static(path.join(__dirname, 'public'))); // serve static files

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/game', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'game.html'));
});

app.get('/profile', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'profile.html'));
});

app.listen(PORT, () => console.log(`🚀 Server running at http://localhost:${PORT}`));