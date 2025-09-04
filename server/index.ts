
import express from 'express';
import { Client, GatewayIntentBits } from 'discord.js';
import path from 'path';
import fs from 'fs';

const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Store active bots and their tokens
const activeBots = new Map<string, Client>();
const botTokens = new Map<string, string>();
const BOTS_FILE = path.join(process.cwd(), 'saved_bots.json');

// Load saved bots on startup
function loadSavedBots() {
  try {
    if (fs.existsSync(BOTS_FILE)) {
      const data = fs.readFileSync(BOTS_FILE, 'utf-8');
      const savedBots = JSON.parse(data);
      
      Object.entries(savedBots).forEach(([botId, token]: [string, any]) => {
        botTokens.set(botId, token);
        console.log(`🔄 Attempting to restore bot: ${botId}`);
        startBotWithReconnect(token, botId, true);
      });
    }
  } catch (error) {
    console.error('Error loading saved bots:', error);
  }
}

// Save bots to file
function saveBots() {
  try {
    const botsToSave = Object.fromEntries(botTokens.entries());
    fs.writeFileSync(BOTS_FILE, JSON.stringify(botsToSave, null, 2));
  } catch (error) {
    console.error('Error saving bots:', error);
  }
}

// Serve the main page
app.get('/', (req, res) => {
  res.sendFile(path.join(process.cwd(), 'public', 'index.html'));
});

// Create bot with auto-reconnect functionality
async function startBotWithReconnect(token: string, botId: string, isRestore = false, status = 'online'): Promise<Client | null> {
  try {
    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages
      ]
    });

    let reconnectAttempts = 0;
    const maxReconnectAttempts = 5;
    const reconnectDelay = 30000; // 30 seconds

    // Bot ready event
    client.once('ready', () => {
      console.log(`✅ Bot ${client.user?.tag} is now online and ready!`);
      
      // Set bot status
      const presenceMap: any = {
        'online': 'online',
        'idle': 'idle', 
        'dnd': 'dnd',
        'offline': 'invisible'
      };
      
      client.user?.setStatus(presenceMap[status] || 'online');
      
      reconnectAttempts = 0; // Reset attempts on successful connection
    });

    // Handle disconnections
    client.on('disconnect', () => {
      console.log(`⚠️  Bot ${botId} disconnected, attempting to reconnect...`);
    });

    client.on('error', (error) => {
      console.error(`❌ Bot ${botId} error:`, error.message);
      
      // Auto-reconnect on error
      if (reconnectAttempts < maxReconnectAttempts) {
        setTimeout(() => {
          reconnectAttempts++;
          console.log(`🔄 Reconnection attempt ${reconnectAttempts}/${maxReconnectAttempts} for bot ${botId}`);
          
          if (client.isReady()) {
            client.destroy();
          }
          
          startBotWithReconnect(token, botId, true);
        }, reconnectDelay * reconnectAttempts);
      } else {
        console.error(`💀 Bot ${botId} failed to reconnect after ${maxReconnectAttempts} attempts`);
      }
    });

    // Message handler
    client.on('messageCreate', (message) => {
      if (message.author.bot) return;

      // Simple ping command
      if (message.content === '!ping') {
        message.reply('Pong! 🏓');
      }

      // Hello command
      if (message.content === '!hello') {
        message.reply(`Hello ${message.author.username}! 👋`);
      }

      // Server info command
      if (message.content === '!serverinfo') {
        if (message.guild) {
          message.reply(`Server: ${message.guild.name}\nMembers: ${message.guild.memberCount}`);
        }
      }

      // Status command
      if (message.content === '!status') {
        const uptime = Math.floor(client.uptime! / 1000);
        message.reply(`🤖 Bot Status: Online ✅\n⏱️ Uptime: ${uptime} seconds\n🔄 Auto-reconnect: Enabled`);
      }
    });

    // Login the bot
    await client.login(token);

    // Store the bot and its token
    activeBots.set(botId, client);
    botTokens.set(botId, token);
    
    if (!isRestore) {
      saveBots();
    }

    return client;

  } catch (error) {
    console.error(`Error starting bot ${botId}:`, error);
    return null;
  }
}

// Start a Discord bot
app.post('/api/start-bot', async (req, res) => {
  const { token, botId, status = 'online' } = req.body;

  if (!token) {
    return res.status(400).json({ error: 'Bot token is required' });
  }

  const id = botId || Date.now().toString();
  
  // Check if bot already exists
  if (activeBots.has(id)) {
    return res.status(400).json({ error: 'Bot with this ID already exists' });
  }

  const client = await startBotWithReconnect(token, id, false, status);
  
  if (client) {
    res.json({ 
      success: true, 
      message: 'Bot started successfully with auto-reconnect enabled!',
      botId: id,
      botTag: client.user?.tag 
    });
  } else {
    res.status(500).json({ 
      error: 'Failed to start bot. Please check your token.'
    });
  }
});

// Stop a bot
app.post('/api/stop-bot', (req, res) => {
  const { botId } = req.body;

  if (!botId) {
    return res.status(400).json({ error: 'Bot ID is required' });
  }

  const bot = activeBots.get(botId);
  if (!bot) {
    return res.status(404).json({ error: 'Bot not found' });
  }

  bot.destroy();
  activeBots.delete(botId);
  botTokens.delete(botId);
  saveBots(); // Save updated bot list

  console.log(`🛑 Bot ${botId} stopped and removed from saved list`);
  res.json({ success: true, message: 'Bot stopped successfully!' });
});

// Update bot status
app.post('/api/update-bot-status', async (req, res) => {
  const { botId, status } = req.body;

  if (!botId || !status) {
    return res.status(400).json({ error: 'Bot ID and status are required' });
  }

  const bot = activeBots.get(botId);
  if (!bot) {
    return res.status(404).json({ error: 'Bot not found' });
  }

  try {
    const presenceMap: any = {
      'online': 'online',
      'idle': 'idle', 
      'dnd': 'dnd',
      'offline': 'invisible'
    };
    
    bot.user?.setStatus(presenceMap[status] || 'online');
    console.log(`🔄 Bot ${botId} status updated to ${status}`);
    
    res.json({ success: true, message: 'Status updated successfully!' });
  } catch (error) {
    console.error(`Error updating bot status:`, error);
    res.status(500).json({ error: 'Failed to update bot status' });
  }
});

// Stop all bots
app.post('/api/stop-all-bots', (req, res) => {
  try {
    let stoppedCount = 0;
    
    activeBots.forEach((bot, botId) => {
      bot.destroy();
      stoppedCount++;
    });
    
    activeBots.clear();
    botTokens.clear();
    saveBots();
    
    console.log(`🛑 Stopped ${stoppedCount} bots`);
    res.json({ success: true, message: `Stopped ${stoppedCount} bots successfully!` });
  } catch (error) {
    console.error('Error stopping all bots:', error);
    res.status(500).json({ error: 'Failed to stop all bots' });
  }
});

// Get active bots
app.get('/api/bots', (req, res) => {
  const bots = Array.from(activeBots.entries()).map(([id, client]) => ({
    id,
    tag: client.user?.tag,
    status: client.isReady() ? (client.user?.presence?.status || 'online') : 'offline'
  }));

  res.json({ bots });
});

// Monitor bot health every 5 minutes
function monitorBots() {
  setInterval(() => {
    console.log(`🔍 Monitoring ${activeBots.size} active bots...`);
    
    activeBots.forEach((client, botId) => {
      if (!client.isReady()) {
        console.log(`⚠️  Bot ${botId} is not ready, attempting restart...`);
        const token = botTokens.get(botId);
        if (token) {
          client.destroy();
          activeBots.delete(botId);
          startBotWithReconnect(token, botId, true);
        }
      }
    });
  }, 300000); // 5 minutes
}

// Start server
app.listen(port, '0.0.0.0', () => {
  console.log(`🚀 Discord Bot Hosting Server running on http://0.0.0.0:${port}`);
  console.log(`📡 Server is ready to host Discord bots!`);
  console.log(`🔄 Auto-reconnect and persistence enabled!`);
  
  // Load saved bots and start monitoring
  loadSavedBots();
  monitorBots();
});
