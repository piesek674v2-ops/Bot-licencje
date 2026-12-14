const http = require('http');
const crypto = require('crypto');
const {
  Client,
  GatewayIntentBits,
  SlashCommandBuilder,
  REST,
  Routes,
  EmbedBuilder,
} = require('discord.js');
const mongoose = require('mongoose');

const TOKEN = process.env.DISCORD_TOKEN;
const MONGODB_URI = process.env.MONGODB_URI;

const CLIENT_ID = "1580291879524900996";
const GUILD_ID = "1493971997850603601";
const LICENSE_CHANNEL_ID = "1580290298905624686";
const ADMIN_ROLE_ID = "1580290556356206592";
const OWNER_ROLE_ID = "1580290556356206592";
const PURCHASED_CHANNEL_ID = "1582047839494738082";

const PORT = Number(process.env.PORT) || 10000;

if (!TOKEN) {
  throw new Error('Brak zmiennej środowiskowej DISCORD_TOKEN.');
}
if (!MONGODB_URI) {
  throw new Error('Brak zmiennej środowiskowej MONGODB_URI.');
}

// Lekki serwer HTTP dla Render.com
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Bot licencyjny działa poprawnie.');
});

server.listen(PORT, () => {
  console.log(`Serwer HTTP działa na porcie ${PORT}`);
});

// Schemat i model MongoDB
const licenseSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    username: { type: String, required: true },
    product: { type: String, required: true },
    active: { type: Boolean, default: true },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

const License = mongoose.model('License', licenseSchema);

function generateLicenseCode() {
  const part1 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const part2 = crypto.randomBytes(2).toString('hex').toUpperCase();
  const part3 = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `VHUB-${part1}-${part2}-${part3}`;
}

function hasStaffRole(member) {
  if (!member || !member.roles) return false;
  return (
    member.roles.cache.has(ADMIN_ROLE_ID) ||
    member.roles.cache.has(OWNER_ROLE_ID)
  );
}

const commands = [
  new SlashCommandBuilder()
    .setName('generuj')
    .setDescription('Generuje licencję dla gracza i wysyła powiadomienia na kanały')
    .addUserOption((option) =>
      option
        .setName('gracz')
        .setDescription('Gracz, dla którego generujesz licencję')
        .setRequired(true)
    )
    .addStringOption((option) =>
      option
        .setName('produkt')
        .setDescription('Nazwa produktu lub licencji')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('sprawdz')
    .setDescription('Sprawdza status licencji po kodzie')
    .addStringOption((option) =>
      option
        .setName('kod')
        .setDescription('Kod licencji (np. VHUB-XXXX-XXXX-XXXX)')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('usun')
    .setDescription('Usuwa licencję po kodzie')
    .addStringOption((option) =>
      option
        .setName('kod')
        .setDescription('Kod licencji do usunięcia')
        .setRequired(true)
    ),
].map((cmd) => cmd.toJSON());

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once('clientReady', async (readyClient) => {
  try {
    const rest = new REST({ version: '10' }).setToken(TOKEN);
    const appId = CLIENT_ID || readyClient.user.id;

    await rest.put(Routes.applicationGuildCommands(appId, GUILD_ID), {
      body: commands,
    });

    console.log(`Zalogowano jako ${readyClient.user.tag} i zarejestrowano komendy.`);
  } catch (err) {
    console.error('Błąd podczas rejestracji komend:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (!hasStaffRole(interaction.member)) {
      await interaction.reply({
        content: 'Nie masz uprawnień do używania tej komendy.',
        ephemeral: true,
      });
      return;
    }

    if (interaction.commandName === 'generuj') {
      await interaction.deferReply({ ephemeral: true });

      const targetUser = interaction.options.getUser('gracz', true);
      const product = interaction.options.getString('produkt', true).trim();

      let code = generateLicenseCode();
      while (await License.exists({ code })) {
        code = generateLicenseCode();
      }

      await License.create({
        code,
        userId: targetUser.id,
        username: targetUser.username,
        product,
      });

      // 1. Kanał prywatny z kodem licencji (LICENSE_CHANNEL_ID)
      if (LICENSE_CHANNEL_ID) {
        const licenseChannel = await client.channels
          .fetch(LICENSE_CHANNEL_ID)
          .catch(() => null);

        if (licenseChannel && licenseChannel.isTextBased()) {
          const adminEmbed = new EmbedBuilder()
            .setColor(0x2b2d31)
            .setTitle('🔑 Wygenerowano nową licencję')
            .addFields(
              { name: 'Gracz', value: `${targetUser} (\`${targetUser.username}\`)`, inline: true },
              { name: 'Produkt', value: product, inline: true },
              { name: 'Kod licencji', value: `||\`${code}\`||`, inline: false }
            )
            .setTimestamp();

          await licenseChannel.send({ embeds: [adminEmbed] });
        }
      }

      // 2. Kanał publiczny dla graczy (BEZ KODU — tylko nick gracza i produkt)
      if (PURCHASED_CHANNEL_ID) {
        const purchasedChannel = await client.channels
          .fetch(PURCHASED_CHANNEL_ID)
          .catch(() => null);

        if (purchasedChannel && purchasedChannel.isTextBased()) {
          const publicEmbed = new EmbedBuilder()
            .setColor(0x57f287)
            .setTitle('🛒 Nowy zakup!')
            .addFields(
              { name: 'Gracz', value: targetUser.username, inline: true },
              { name: 'Produkt', value: product, inline: true }
            )
            .setTimestamp();

          await purchasedChannel.send({ embeds: [publicEmbed] });
        }
      }

      await interaction.editReply({
        content: `Wygenerowano licencję dla **${targetUser.username}** na produkt **${product}**.`,
      });
      return;
    }

    if (interaction.commandName === 'sprawdz') {
      await interaction.deferReply({ ephemeral: true });
      const code = interaction.options.getString('kod', true).trim().toUpperCase();
      const found = await License.findOne({ code });

      if (!found) {
        await interaction.editReply({ content: `Nie znaleziono licencji o kodzie \`${code}\`.` });
        return;
      }

      const infoEmbed = new EmbedBuilder()
        .setColor(found.active ? 0x3498db : 0xe74c3c)
        .setTitle('📄 Szczegóły licencji')
        .addFields(
          { name: 'Kod', value: `\`${found.code}\``, inline: true },
          { name: 'Gracz', value: `${found.username} (\`${found.userId}\`)`, inline: true },
          { name: 'Produkt', value: found.product, inline: true },
          { name: 'Status', value: found.active ? 'Aktywna' : 'Nieaktywna', inline: true }
        )
        .setTimestamp(found.createdAt);

      await interaction.editReply({ embeds: [infoEmbed] });
      return;
    }

    if (interaction.commandName === 'usun') {
      await interaction.deferReply({ ephemeral: true });
      const code = interaction.options.getString('kod', true).trim().toUpperCase();
      const deleted = await License.findOneAndDelete({ code });

      if (!deleted) {
        await interaction.editReply({ content: `Nie znaleziono licencji o kodzie \`${code}\`.` });
        return;
      }

      await interaction.editReply({
        content: `Usunięto licencję \`${deleted.code}\` przypisaną do **${deleted.username}**.`,
      });
    }
  } catch (err) {
    console.error('Błąd obsługi komendy:', err);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: 'Wystąpił błąd podczas wykonywania komendy.' }).catch(() => null);
    } else {
      await interaction.reply({ content: 'Wystąpił błąd podczas wykonywania komendy.', ephemeral: true }).catch(() => null);
    }
  }
});

async function start() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Połączono z MongoDB.');
    await client.login(TOKEN);
  } catch (err) {
    console.error('Błąd uruchomienia bota:', err);
    process.exit(1);
  }
}

start();
